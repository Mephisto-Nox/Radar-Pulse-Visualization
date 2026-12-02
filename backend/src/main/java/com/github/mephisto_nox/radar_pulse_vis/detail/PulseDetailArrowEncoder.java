package com.github.mephisto_nox.radar_pulse_vis.detail;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.arrow.memory.BufferAllocator;
import org.apache.arrow.memory.RootAllocator;
import org.apache.arrow.vector.BigIntVector;
import org.apache.arrow.vector.SmallIntVector;
import org.apache.arrow.vector.UInt2Vector;
import org.apache.arrow.vector.UInt4Vector;
import org.apache.arrow.vector.VectorSchemaRoot;
import org.apache.arrow.vector.ipc.ArrowStreamWriter;
import org.apache.arrow.vector.types.pojo.Schema;
import org.apache.arrow.vector.FieldVector;
import org.springframework.stereotype.Component;

/** Encodes each subscription snapshot/delta as a self-contained Arrow IPC stream with SoA columns. */
@Component
public class PulseDetailArrowEncoder implements AutoCloseable {
    private final BufferAllocator allocator = new RootAllocator(256L * 1024 * 1024);

    public byte[] encode(String receiverId, List<PulseDetailStore.PulsePoint> pulses, boolean snapshot) throws IOException {
        BigIntVector toa = new BigIntVector("toa_ns", allocator);
        UInt4Vector frequency = new UInt4Vector("frequency_khz", allocator);
        UInt4Vector width = new UInt4Vector("pulse_width_ns", allocator);
        SmallIntVector power = new SmallIntVector("power_tenth_dbm", allocator);
        UInt2Vector angle = new UInt2Vector("aoa_hundredth_degree", allocator);
        UInt2Vector emitter = new UInt2Vector("emitter_ref", allocator);
        List<FieldVector> vectors = new ArrayList<>(List.of(toa, frequency, width, power, angle, emitter));
        try (VectorSchemaRoot root = new VectorSchemaRoot(new Schema(vectors.stream().map(FieldVector::getField).toList(),
                Map.of("receiver_id", receiverId, "time_base", "COMMON_TOA_NS", "snapshot", Boolean.toString(snapshot))), vectors, pulses.size())) {
            for (int i = 0; i < pulses.size(); i++) {
                var pulse = pulses.get(i);
                toa.setSafe(i, pulse.toaNs());
                frequency.setSafe(i, (int) pulse.frequencyKHz());
                width.setSafe(i, (int) pulse.pulseWidthNs());
                power.setSafe(i, (short) pulse.powerTenthDbm());
                angle.setSafe(i, (char) pulse.aoaHundredthDegree());
                emitter.setSafe(i, (char) pulse.emitterRef());
            }
            vectors.forEach(vector -> vector.setValueCount(pulses.size()));
            root.setRowCount(pulses.size());
            try (ByteArrayOutputStream output = new ByteArrayOutputStream();
                 ArrowStreamWriter writer = new ArrowStreamWriter(root, null, output)) {
                writer.start();
                writer.writeBatch();
                writer.end();
                return output.toByteArray();
            }
        } finally {
            vectors.forEach(FieldVector::close);
        }
    }

    @Override public void close() { allocator.close(); }
}
