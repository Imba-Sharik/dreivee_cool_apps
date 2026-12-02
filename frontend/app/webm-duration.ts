function readElement(data: Uint8Array, offset: number) {
  const idWidth = vintWidth(data[offset]);
  const sizeOffset = offset + idWidth;
  const sizeWidth = vintWidth(data[sizeOffset]);
  const body = sizeOffset + sizeWidth;
  if (!idWidth || idWidth > 4 || !sizeWidth || body > data.length) return;
  let id = 0;
  for (let i = offset; i < sizeOffset; i++) id = id * 256 + data[i];
  const marker = 0x80 >> (sizeWidth - 1);
  let size = data[sizeOffset] & (marker - 1);
  let unknown = size === marker - 1;
  for (let i = sizeOffset + 1; i < body; i++) {
    size = size * 256 + data[i];
    unknown &&= data[i] === 255;
  }
  return { id, sizeOffset, sizeWidth, body, end: body + size, unknown };
}

function vintWidth(byte: number | undefined) {
  if (!byte) return 0;
  return 8 - Math.floor(Math.log2(byte));
}

function readInfo(data: Uint8Array) {
  const header = readElement(data, 0);
  const segment = header && readElement(data, header.end);
  if (header?.id !== 0x1a45dfa3 || segment?.id !== 0x18538067 || !segment.unknown) return;
  let info = readElement(data, segment.body);
  // A live recording may reserve header space with leading EBML Void elements.
  while (info?.id === 0xec && !info.unknown) info = readElement(data, info.end);
  if (info?.id === 0x1549a966 && !info.unknown && info.end <= data.length) return info;
}

// Chrome's live MediaRecorder may omit Duration or report a one-tick placeholder.
export async function withWebmDuration(file: File, durationMs: number) {
  if (!file.type.startsWith("audio/webm") || durationMs <= 0) return file;
  const headerBytes = 4096;
  let data = new Uint8Array(await file.slice(0, headerBytes).arrayBuffer());
  let info = readInfo(data);
  if (!info && data.length < file.size) {
    // Keep compatibility with recorders that put more metadata before Segment Info.
    data = new Uint8Array(await file.arrayBuffer());
    info = readInfo(data);
  }
  if (!info) return file;

  let scale = 1_000_000;
  let durationField: ReturnType<typeof readElement>;
  for (let offset = info.body; offset < info.end;) {
    const element = readElement(data, offset);
    if (!element || element.unknown || element.end > info.end) return file;
    if (element.id === 0x4489) durationField = element;
    if (element.id === 0x2ad7b1) {
      scale = 0;
      for (let i = element.body; i < element.end; i++) scale = scale * 256 + data[i];
    }
    offset = element.end;
  }
  if (!Number.isSafeInteger(scale) || scale <= 0) return file;

  const ticks = durationMs * 1_000_000 / scale;
  if (durationField) {
    const view = new DataView(data.buffer);
    const { body, end } = durationField;
    if (end - body === 4 && view.getFloat32(body) <= 1) view.setFloat32(body, ticks);
    else if (end - body === 8 && view.getFloat64(body) <= 1) view.setFloat64(body, ticks);
    else return file;
    return new File([data.subarray(0, end), file.slice(end)], file.name, { type: file.type });
  }

  const duration = new Uint8Array([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0]);
  new DataView(duration.buffer).setFloat64(3, ticks);
  let size = info.end - info.body + duration.length;
  const marker = 0x80 >> (info.sizeWidth - 1);
  if (size >= 2 ** (7 * info.sizeWidth) - 1) return file;
  const prefix = data.slice(0, info.end);
  for (let i = info.body - 1; i >= info.sizeOffset; i--) {
    prefix[i] = size % 256;
    size = Math.floor(size / 256);
  }
  prefix[info.sizeOffset] |= marker;
  return new File([prefix, duration, file.slice(info.end)], file.name, { type: file.type });
}
