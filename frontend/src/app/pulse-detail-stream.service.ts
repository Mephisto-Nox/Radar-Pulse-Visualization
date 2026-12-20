import { Injectable, signal } from '@angular/core';
import { Schema, Table, tableFromArrays, tableFromIPC, tableToIPC } from 'apache-arrow';
import { FrequencyRangeMHz } from './pulse-detail-filters.service';

export interface DetailPulse {
  receiverId: string;
  toaNs: bigint;
  frequencyKHz: number;
  pulseWidthNs: number;
  powerTenthDbm: number;
  aoaHundredthDegree: number;
  emitterRef: number;
}
export interface DetailSubscription {
  receiverId: string; windowMs: number; selectionMode: 'emitter' | 'range' | 'frequencies';
  emitterRef: number; frequencyFromMHz: number; frequencyToMHz: number;
  frequenciesMHz: number[]; toleranceMHz: number; filterFrequencyFromMHz: number; filterFrequencyToMHz: number;
  filterFrequencyRangesMHz: FrequencyRangeMHz[];
  angleFromDegrees: number; angleToDegrees: number; pulseWidthFromUs: number; pulseWidthToUs: number;
  powerFromDbm: number; powerToDbm: number; paused: boolean;
}
export interface DetailStatistics { count: number; meanPriUs: number; stdPriUs: number; trend: string; }
export interface DetailLoadStatus { displayedCount: number; discardedCount: number; maxPoints: number; windowMs: number; reduced: boolean; }

const CAPACITY = 5_000;
const MAX_DISPLAY_PULSES = CAPACITY;
const TIME_BASE = 'COMMON_TOA_NS';

export class PulseDetailRing {
  readonly toaNs = new BigInt64Array(CAPACITY);
  readonly frequencyKHz = new Uint32Array(CAPACITY);
  readonly pulseWidthNs = new Uint32Array(CAPACITY);
  readonly powerTenthDbm = new Int16Array(CAPACITY);
  readonly aoaHundredthDegree = new Uint16Array(CAPACITY);
  readonly emitterRef = new Uint16Array(CAPACITY);
  private start = 0;
  private length = 0;
  applyDelta(buffer: ArrayBuffer): { receiverId: string; snapshot: boolean } {
    const table = tableFromIPC(new Uint8Array(buffer));
    const receiverId = table.schema.metadata.get('receiver_id') ?? '';
    const timeBase = table.schema.metadata.get('time_base') ?? '';
    const snapshot = table.schema.metadata.get('snapshot') === 'true';
    if (!receiverId || timeBase !== TIME_BASE) throw new Error('Unsupported receiver or TOA time base');
    const toa = table.getChild('toa_ns'), frequency = table.getChild('frequency_khz'), width = table.getChild('pulse_width_ns');
    const power = table.getChild('power_tenth_dbm'), angle = table.getChild('aoa_hundredth_degree'), emitter = table.getChild('emitter_ref');
    if (!toa || !frequency || !width || !power || !angle || !emitter) throw new Error('Arrow block does not contain the PDW SoA schema');
    if (snapshot) { this.start = 0; this.length = 0; }
    for (let i = 0; i < table.numRows; i++) {
      const index = (this.start + this.length) % CAPACITY;
      if (this.length === CAPACITY) this.start = (this.start + 1) % CAPACITY;
      else this.length++;
      this.toaNs[index] = BigInt(toa.get(i) as bigint);
      this.frequencyKHz[index] = Number(frequency.get(i));
      this.pulseWidthNs[index] = Number(width.get(i));
      this.powerTenthDbm[index] = Number(power.get(i));
      this.aoaHundredthDegree[index] = Number(angle.get(i));
      this.emitterRef[index] = Number(emitter.get(i));
    }
    return { receiverId, snapshot };
  }
  at(position: number, receiverId = ''): DetailPulse {
    if (position < 0 || position >= this.length) throw new RangeError('Pulse index outside ring');
    const i = (this.start + position) % CAPACITY;
    return { receiverId, toaNs: this.toaNs[i], frequencyKHz: this.frequencyKHz[i], pulseWidthNs: this.pulseWidthNs[i],
      powerTenthDbm: this.powerTenthDbm[i], aoaHundredthDegree: this.aoaHundredthDegree[i], emitterRef: this.emitterRef[i] };
  }
  snapshot(receiverId: string): DetailPulse[] { return Array.from({ length: this.length }, (_, i) => this.at(i, receiverId)); }
  get size(): number { return this.length; }
}

@Injectable({ providedIn: 'root' })
export class PulseDetailStreamService {
  readonly status = signal<'connecting' | 'connected' | 'disconnected' | 'error'>('disconnected');
  readonly pulses = signal<DetailPulse[]>([]);
  readonly revision = signal(0);
  readonly statistics = signal<DetailStatistics | null>(null);
  readonly loadStatus = signal<DetailLoadStatus | null>(null);
  readonly receivers = signal<string[]>(['RX-01']);
  readonly ring = new PulseDetailRing();
  private socket?: WebSocket;
  private reconnectTimer?: number;
  private mockTimer?: number;
  private loadStatusTimer?: number;
  private pendingDisplayedCount = 0;
  private pendingDiscardedCount = 0;
  private pendingMaxPoints = MAX_DISPLAY_PULSES;
  private pendingWindowMs = 250;
  private closed = true;
  private mock = false;
  private configuration?: DetailSubscription;
  private mockNowNs = 10_000_000_000n;
  private latestToaNs: bigint | null = null;
  private latestToaReceivedAt = 0;
  private toaRate = 1;

  /** Interpolates the PDW TOA clock using its measured rate between received blocks. */
  currentToaNs(): bigint | null {
    if (this.latestToaNs === null) return null;
    const elapsedNs = Math.max(0, (performance.now() - this.latestToaReceivedAt) * 1_000_000 * this.toaRate);
    return this.latestToaNs + BigInt(Math.round(elapsedNs));
  }

  connect(configuration: DetailSubscription, mock = false): void {
    if (this.closed) {
      this.pendingDisplayedCount = 0;
      this.pendingDiscardedCount = 0;
      this.loadStatus.set(null);
    }
    this.configuration = configuration; this.mock = mock; this.closed = false;
    this.startLoadStatusTimer();
    if (mock) { this.startMock(true); return; }
    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) { this.sendConfiguration(); return; }
    this.status.set('connecting');
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws/pulse-detail`);
    socket.binaryType = 'arraybuffer'; this.socket = socket;
    socket.onopen = () => { if (this.socket !== socket) return; this.status.set('connected'); this.sendConfiguration(); };
    socket.onmessage = event => { if (this.socket !== socket) return; this.handleMessage(event.data); };
    socket.onerror = () => { if (this.socket === socket) this.status.set('error'); };
    socket.onclose = () => { if (this.socket !== socket) return; this.socket = undefined; this.status.set('disconnected'); if (!this.closed) this.reconnectTimer = window.setTimeout(() => this.connect(this.configuration!, false), 1_000); };
  }
  update(configuration: DetailSubscription): void {
    this.configuration = configuration;
    if (this.mock) { this.startMock(true); return; }
    this.sendConfiguration();
  }
  disconnect(): void { this.closed = true; window.clearTimeout(this.reconnectTimer); window.clearInterval(this.mockTimer); window.clearInterval(this.loadStatusTimer); this.mockTimer = undefined; this.loadStatusTimer = undefined; const socket=this.socket; this.socket=undefined; socket?.close(); this.status.set('disconnected'); }
  private sendConfiguration(): void { if (this.socket?.readyState === WebSocket.OPEN && this.configuration) this.socket.send(JSON.stringify({ type: 'subscribe', ...this.configuration })); }
  private handleMessage(data: string | ArrayBuffer): void {
    if (typeof data !== 'string') {
      try {
        const info = this.ring.applyDelta(data);
        const pulses = this.ring.snapshot(info.receiverId);
        this.pulses.set(pulses);
        const incomingToa = pulses.reduce<bigint | null>((latest, pulse) => latest === null || pulse.toaNs > latest ? pulse.toaNs : latest, null);
        if (incomingToa !== null) this.anchorToa(incomingToa, info.snapshot);
        this.revision.update(value => value + 1);
      }
      catch { this.status.set('error'); }
      return;
    }
    try {
      const message=JSON.parse(data) as Record<string, unknown>;
      if (message['type']==='status' && Array.isArray(message['receivers'])) this.receivers.set(message['receivers'].filter((v): v is string=>typeof v==='string'));
      if (message['type']==='statistics' && typeof message['count']==='number') this.statistics.set({ count: message['count'], meanPriUs: Number(message['meanPriUs']), stdPriUs: Number(message['stdPriUs']), trend: String(message['trend']) });
      if (message['type']==='detail-load' && typeof message['displayedCount']==='number') {
        this.pendingDisplayedCount += message['displayedCount'];
        this.pendingDiscardedCount += Math.max(0, Number(message['filteredCount']) - message['displayedCount']);
        this.pendingMaxPoints = Number(message['maxPoints']) || MAX_DISPLAY_PULSES;
        this.pendingWindowMs = Number(message['windowMs']) || this.pendingWindowMs;
      }
      if (message['type']==='detail-load' && typeof message['latestToaNs']==='string' && message['latestToaNs']) {
        try { this.anchorToa(BigInt(message['latestToaNs']), false); } catch { /* Ignore malformed timing metadata. */ }
      }
    } catch { this.status.set('error'); }
  }
  private startMock(snapshot: boolean): void {
    window.clearInterval(this.mockTimer); this.mockTimer = undefined; this.status.set('connected');
    if (!this.configuration) return;
    if (snapshot) {
      this.mockNowNs=10_000_000_000n;
      const initial=Array.from({length:800},()=>this.makeMockPulse());
      const visible = initial.filter(pulse => this.mockPassesFilters(pulse));
      this.handleMessage(encodePulseArrowBlock(this.configuration.receiverId,visible,true));
      this.recordMockLoad(visible.length, visible.length);
    }
    this.mockTimer=window.setInterval(()=>{ if(this.configuration?.paused)return; const delta=Array.from({length:16},()=>this.makeMockPulse()); const visible=delta.filter(pulse=>this.mockPassesFilters(pulse)); this.handleMessage(encodePulseArrowBlock(this.configuration!.receiverId,visible,false)); this.recordMockLoad(visible.length, visible.length); this.updateMockStats(); },20);
    this.updateMockStats();
  }
  private makeMockPulse(): DetailPulse {
    if (!this.configuration) throw new Error('Mock detail stream has no subscription');
    const emitter=(Math.floor(Math.random()*3)+1), center=[9_400_000,9_410_000,9_620_000][emitter-1];
    this.mockNowNs+=BigInt(Math.round(500_000+Math.random()*1_000_000));
    return {receiverId:this.configuration.receiverId,toaNs:this.mockNowNs,frequencyKHz:center+Math.round((Math.random()-.5)*4_000),pulseWidthNs:Math.round(200+Math.random()*1_800),powerTenthDbm:-650+Math.round(Math.random()*350),aoaHundredthDegree:Math.round(Math.random()*35_999),emitterRef:emitter};
  }
  private updateMockStats(): void {
    const selected=this.pulses().filter(p=>this.configuration && this.mockMatches(p));
    const intervals=selected.slice(1).map((p,i)=>Number(p.toaNs-selected[i].toaNs)/1_000);
    const mean=intervals.length?intervals.reduce((a,b)=>a+b,0)/intervals.length:0;
    const sd=intervals.length?Math.sqrt(intervals.reduce((a,b)=>a+(b-mean)**2,0)/intervals.length):0;
    this.statistics.set({count:selected.length,meanPriUs:mean,stdPriUs:sd,trend:intervals.length<5?'insufficient':sd/Math.max(1,mean)<.03?'constant':'jitter-or-mixed'});
  }
  private mockMatches(pulse: DetailPulse): boolean {
    const c=this.configuration!;
    const frequencyMHz=pulse.frequencyKHz/1000;
    if(!this.mockPassesFilters(pulse))return false;
    if(c.selectionMode==='range')return frequencyMHz>=c.frequencyFromMHz&&frequencyMHz<=c.frequencyToMHz;
    if(c.selectionMode==='frequencies')return c.frequenciesMHz.some(f=>Math.abs(frequencyMHz-f)<=c.toleranceMHz);
    return pulse.emitterRef===c.emitterRef;
  }
  private mockPassesFilters(pulse: DetailPulse): boolean {
    const c=this.configuration!;
    const frequencyMHz=pulse.frequencyKHz/1000, widthUs=pulse.pulseWidthNs/1000, powerDbm=pulse.powerTenthDbm/10, angle=pulse.aoaHundredthDegree/100;
    const angleMatches=c.angleFromDegrees<=c.angleToDegrees?angle>=c.angleFromDegrees&&angle<=c.angleToDegrees:angle>=c.angleFromDegrees||angle<=c.angleToDegrees;
    const frequencyMatches = c.filterFrequencyRangesMHz.some(range =>
      frequencyMHz >= range.fromMHz && frequencyMHz <= range.toMHz);
    return frequencyMatches&&angleMatches
      &&widthUs>=c.pulseWidthFromUs&&widthUs<=c.pulseWidthToUs&&powerDbm>=c.powerFromDbm&&powerDbm<=c.powerToDbm;
  }
  private anchorToa(incomingToa: bigint, resetRate: boolean): void {
    const receivedAt = performance.now();
    if (resetRate) this.toaRate = 1;
    else if (this.latestToaNs !== null) {
      const elapsedNs = (receivedAt - this.latestToaReceivedAt) * 1_000_000;
      const toaDelta = incomingToa - this.latestToaNs;
      if (elapsedNs > 0 && toaDelta > 0n) {
        const measuredRate = Number(toaDelta) / elapsedNs;
        if (Number.isFinite(measuredRate) && measuredRate >= 0.05 && measuredRate <= 20) {
          this.toaRate = this.toaRate * 0.7 + measuredRate * 0.3;
        }
      }
    }
    this.latestToaNs = incomingToa;
    this.latestToaReceivedAt = receivedAt;
  }
  private startLoadStatusTimer(): void {
    if (this.loadStatusTimer !== undefined) return;
    this.loadStatusTimer = window.setInterval(() => {
      this.loadStatus.set({
        displayedCount: this.pendingDisplayedCount,
        discardedCount: this.pendingDiscardedCount,
        maxPoints: this.pendingMaxPoints,
        windowMs: this.pendingWindowMs,
        reduced: this.pendingDiscardedCount > 0,
      });
      this.pendingDisplayedCount = 0;
      this.pendingDiscardedCount = 0;
    }, 1_000);
  }
  private recordMockLoad(filteredCount: number, displayedCount: number): void {
    this.pendingDisplayedCount += displayedCount;
    this.pendingDiscardedCount += Math.max(0, filteredCount - displayedCount);
    this.pendingMaxPoints = MAX_DISPLAY_PULSES;
    this.pendingWindowMs = this.configuration?.windowMs ?? this.pendingWindowMs;
  }
}

export function encodePulseArrowBlock(receiverId: string, pulses: DetailPulse[], snapshot: boolean): ArrayBuffer {
  const table=tableFromArrays({
    toa_ns:BigInt64Array.from(pulses,pulse=>pulse.toaNs),
    frequency_khz:Uint32Array.from(pulses,pulse=>pulse.frequencyKHz),
    pulse_width_ns:Uint32Array.from(pulses,pulse=>pulse.pulseWidthNs),
    power_tenth_dbm:Int16Array.from(pulses,pulse=>pulse.powerTenthDbm),
    aoa_hundredth_degree:Uint16Array.from(pulses,pulse=>pulse.aoaHundredthDegree),
    emitter_ref:Uint16Array.from(pulses,pulse=>pulse.emitterRef),
  });
  const schema=new Schema(table.schema.fields,new Map([['receiver_id',receiverId],['time_base',TIME_BASE],['snapshot',String(snapshot)]]));
  const bytes=tableToIPC(new Table(schema,table.batches),'stream');
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
}
