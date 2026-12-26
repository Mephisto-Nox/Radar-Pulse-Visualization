# Radar Pulse Visualization - User Manual (English)

Deutsche Fassung: [Benutzerhandbuch](user-manual-de.md).

## 1. Purpose and scope

Radar Pulse Visualization visualizes received Pulse Descriptor Words (PDWs) as a waterfall, an angle-of-arrival (AOA) polar display, and pulse detail charts. It is a display and analysis tool. It does not control a radar transmitter or replace a certified operational, safety, or threat assessment.

The available views are:

- **Start:** Overview of the UDP receiver and Kafka data stream.
- **Waterfall:** Frequency occupancy over time.
- **AOA direction:** Polar view of angle of arrival.
- **Pulse detail:** Selected pulses and their measurements over time of arrival (TOA).

A dedicated emitter list, classification, or emitter tracking is not part of this interface. The Emitter selector in Pulse Detail only filters by the `emitterRef` field supplied by the sender; it does not identify emitters. In the simulator this field is ground truth; a real receiver may not provide it.

## 2. Open the application

Open the web address provided by your installation. For a local Docker Compose setup, the default address is `http://localhost:8080`. The main navigation is on the left.

| Navigation | Purpose |
|---|---|
| Start | System status and entry to the live views |
| Waterfall | Frequency/time view and embedded Pulse Detail |
| AOA direction | Polar view and angle-sector selection |
| Pulse detail | Standalone detail view with selection and display controls |

Use **DE** or **EN** at the top right to change the interface language. The selection is stored in the browser. The theme control switches between light and dark themes; until manually changed, the application follows the operating-system preference. The theme choice is also stored locally in the browser.

## 3. Start page and system status

The Start page shows the status of the UDP receiver and Kafka data stream. `UP` means that the respective backend service reports itself as active. It does not necessarily mean valid PDWs are currently arriving or that every view is up to date.

Select **Open live overview** for the Waterfall or **AOA direction** for the polar view. If data is missing, first read the message on the relevant page, then follow [Troubleshooting](#7-troubleshooting).

## 4. Waterfall

Frequency is shown on the horizontal axis and time on the vertical axis. The newest row is at the top. The logarithmic colour scale represents pulse density; the legend maps colours to the displayed density range.

### Controls

- **Receiver:** Select the receiver to display. `RX-01` is the preconfigured UDP default; other receivers appear when provided by the installation.
- **Time window:** Select 5, 10, or 30 seconds. This sets the displayed time range.
- **Frequency band:** Enter the frequency limits in **From (GHz)** and **To (GHz)**.
- **Mouse zoom:** Drag horizontally across the chart to select a frequency band. The Waterfall then displays that frequency range at higher magnification. **Reset zoom** restores the full frequency range.
- **Amplitude threshold:** Use the slider to set the lower power threshold for display.
- **Pause / Resume:** Freezes the displayed Waterfall rows or resumes the live display. It does not stop radar or UDP reception.

Move the pointer over the chart to read frequency, time, and estimated pulse density at that position. The header metrics show reduction and latency.

### Notices and limitations

- **Data stream delayed:** The latest received data is more than about two seconds old. Check the sender, network, and backend/Kafka status.
- **Data gap detected:** Data is missing for an interval. Missing rows are not interpolated.
- Reduction indicates the share of incoming pulses outside the current frequency or amplitude display range. It is not a measure of network packet loss.

Use **Open pulse detail** to show the detail view directly below the Waterfall.

## 5. AOA direction

The AOA view plots arrival angles on a polar display. **0° is north**. The view displays aggregated directional data; visible individual pulses are not a complete list of all received PDWs.

### Controls

- **Time window:** 5, 10, or 30 seconds.
- **Frequency band:** Set limits in GHz.
- **Amplitude threshold:** Exclude lower-power measurements from the display.
- **Receiver:** Select one or more receivers in the selection field. Depending on your operating system, hold **Ctrl** or **Shift** to select multiple receivers.
- **Radius shows:** Choose whether distance from the centre represents amplitude, frequency, or pulse age.
- **Amplitude range:** When radius represents amplitude, set the minimum and maximum displayed values in dBm.
- **Pause / Resume:** Freezes the current AOA display or resumes updates. Backend reception continues.

### Select an angle sector

Drag the mouse across the polar display from the start angle to the end angle. The selected sector is passed to the Waterfall and filters its displayed pulse density. It also sets the angle range used by Pulse Detail. **Clear sector** removes the selection.

When data is available, the pointer readout shows information for the selected position. A missing-data or delayed-data notice does not necessarily mean the angle controls are faulty; also check the connection status.

## 6. Pulse detail

Open Pulse Detail from the **Pulse detail** navigation item. In the Waterfall view, **Open pulse detail** embeds the same view below the chart.

The Pulse Detail page is currently labelled in German even when the rest of the interface is set to English; the control names below are English translations.

### Select pulses

- **Emitter:** Shows pulses with the selected `emitterRef`.
- **Frequency range:** Shows pulses between the entered frequencies in MHz.
- **Individual frequencies:** Enter one or more comma-separated frequencies in MHz and a tolerance. For example, `9400, 9620` with a tolerance of `6 MHz`.

**Show other pulses as context** renders unselected pulses more faintly, unless they have already been excluded by shared data filters.

### Filters and shared ranges

Under **Data filters**, set limits for frequency (MHz), AOA (degrees), pulse width (µs), and power (dBm). Frequency and power ranges from the Waterfall, and frequency, power, and angle ranges from the AOA view, are also applied. Therefore, a selected AOA sector affects Pulse Detail.

Filters are applied to the incoming detail stream; limits that are too narrow can produce an empty chart. If this happens, check the limits and the selected receiver.

### Chart and time navigation

- **Y-axis:** Choose power (dBm), pulse width (µs), or frequency (MHz).
- **Colour coding:** Colour pulses by frequency, power, pulse width, or emitter.
- **Colour palette:** Choose Spectrum or a colour-blind-friendly palette.
- **Y minimum / Y maximum:** Set the displayed value range. **Auto scale** smoothly adapts it to the measurements.
- **Time window:** Select 100, 250, 500, or 1000 ms.
- **Pause:** Pauses the detail stream for this view. While paused, use the mouse wheel to zoom and drag horizontally to navigate along the TOA time axis. **Resume live** returns to the current range.

Pausing affects only the detail view; PDW reception and backend processing continue.

The right side of the chart represents the latest TOA. Move the pointer over a point to see its TOA, frequency, power, pulse width, angle, and emitter reference. The additional **ΔTOA** chart shows intervals between consecutive selected pulses in microseconds. Statistics include the count, mean PRI, PRI variation, and a trend hint.

The data-reduction status reports how many pulses were displayed or discarded due to the bounded detail-data volume during the last update interval. If needed, loosen filters or broaden the selection rather than expecting data beyond the available time-window options.

## 7. Troubleshooting

1. **No data on the Start page:** Check whether the UDP receiver and Kafka stream report `UP`.
2. **No datagrams received:** Check the sender destination address, UDP port, and network path. The local default port is 5005 unless changed by the installation.
3. **Datagrams arrive, but PDWs are rejected:** The packet format, sync identifier, declared lengths, or checksum may not match the supported input. The current UDP format is a simulator/test format, not a universal manufacturer standard.
4. **PDWs decoded, but no Waterfall rows:** Check Kafka, consumer status, and backend logs.
5. **Stream disconnected or interrupted:** Check the network connection to the backend and reload the page if appropriate. WebSocket connections attempt to reconnect.
6. **Chart remains empty:** Check the receiver, frequency/power limits, selection mode, and time window. A combination that is too restrictive can filter out every pulse.
7. **Latency or data gap:** This indicates delayed processing or missing packets. Pausing only freezes the view; it does not repair a gap.

Administrators can also check `GET /api/health` and `GET /api/pdw/health`. These endpoints report backend/ingest status and counters; they do not replace checks of the sender, network, and Kafka.

## 8. System background

The data path has the following stages:

1. An external receiver or simulator sends PDW datagrams to the backend over UDP.
2. The backend validates packet structure, declared length, and integrity, decodes the PDWs, and normalizes their units.
3. Valid batches are passed to Apache Kafka through a bounded queue. Batches can be dropped under overload; UDP does not guarantee delivery.
4. Waterfall and AOA processors consume the stream independently and calculate compact, time-based tiles. Their time windows use UDP receive time; the Pulse Detail time axis uses the PDW TOA values. Live history is bounded and held in backend memory.
5. The browser receives Waterfall and AOA tiles over WebSockets and renders them. Pulse Detail receives a filtered, bounded detail stream over its own WebSocket connection.

The interface is therefore a visualization, not a bit-exact raw-data recorder. Restarting the backend clears the live history held there. UDP packet loss, a full queue, Kafka delays, or restrictive filters can cause visible gaps or latency.

The currently documented UDP input is the project-specific simulator format with a big-endian packet header, little-endian PDWs, and CRC-32. Before connecting a real receiver, confirm its format with your system administrator. Details are in the [PDW format specification](../interfaces/pdw-format-description.md). Installation and operations information is available in the [project overview](../../README.md).
