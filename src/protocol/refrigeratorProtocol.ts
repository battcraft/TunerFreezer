export type ConnectionState = 0 | 1; // 0 = auth, 1 = data

export const AuthResponseCode = {
  SUCCESS: 0x00,
  TIMEOUT: 0x01,
  UNSUPPORTED_VERSION: 0x02,
  MALFORMED_PACKET: 0x03,
  UNREGISTERED_DEVICE: 0x04,
  INVALID_CHALLENGE_RESPONSE: 0x05,
  INVALID_TOKEN: 0x06,
  UNAUTHORIZED_USER: 0x07,
} as const;

export const AUTH_RESPONSE_LABELS: Record<number, { name: string; description: string }> = {
  [AuthResponseCode.SUCCESS]: {
    name: 'Success',
    description: 'Authentication succeeded; connection state transitions to data (1).',
  },
  [AuthResponseCode.TIMEOUT]: {
    name: 'Timeout',
    description: 'Authentication handshake was not completed within the time limit.',
  },
  [AuthResponseCode.UNSUPPORTED_VERSION]: {
    name: 'Unsupported Version',
    description: 'Protocol version sent in 0x00 Protocol version is not supported.',
  },
  [AuthResponseCode.MALFORMED_PACKET]: {
    name: 'Malformed Packet',
    description: 'Packet payload length or field format is invalid.',
  },
  [AuthResponseCode.UNREGISTERED_DEVICE]: {
    name: 'Unregistered Device',
    description: 'ESP32 MAC address is not registered on the server.',
  },
  [AuthResponseCode.INVALID_CHALLENGE_RESPONSE]: {
    name: 'Invalid Challenge Response',
    description: 'ESP32 HMAC-SHA256 signature did not match the challenge nonce.',
  },
  [AuthResponseCode.INVALID_TOKEN]: {
    name: 'Invalid Token',
    description: 'Web Client Firebase ID token is invalid or expired.',
  },
  [AuthResponseCode.UNAUTHORIZED_USER]: {
    name: 'Unauthorized User',
    description: 'Web Client user/email is not verified or not permitted.',
  },
};

export const AuthClientboundCode = {
  CHALLENGE: 0x00,
  AUTH_RESPONSE: 0x01,
} as const;

export const AuthServerboundCode = {
  PROTOCOL_VERSION: 0x00,
  CHALLENGE_RESPONSE: 0x01,
} as const;

export const DataClientboundCode = {
  USER_INFO_RESPONSE: 0x00,
  SUBSCRIBE_RELAY: 0x01,
  UNSUBSCRIBE_RELAY: 0x02,
  SENSOR_DUMP_RELAY: 0x03,
  SENSOR_DELTA_RELAY: 0x04,
  WRITE_RELAY: 0x05,
  DEVICE_INFO_UPDATE: 0x06,
  WRITE_RESPONSE_RELAY: 0x07,
  OTA_INFO: 0x08,
  OTA_RELAY: 0x09,
  ADMIN_LIST_USERS_RESPONSE: 0x0a,
  ADMIN_USER_DETAILS_RESPONSE: 0x0b,
  ADMIN_DEVICE_REGISTERED_RESPONSE: 0x0c,
  ADMIN_LIST_DEVICES_RESPONSE: 0x0d,
  ADMIN_DEVICE_DETAILS_RESPONSE: 0x0e,
} as const;

export const DataServerboundCode = {
  USER_INFO_REQUEST: 0x00,
  SUBSCRIBE_REQUEST: 0x01,
  UNSUBSCRIBE: 0x02,
  SENSOR_DUMP: 0x03,
  SENSOR_DELTA: 0x04,
  WRITE_REQUEST: 0x05,
  WRITE_RESPONSE: 0x06,
  OTA_TRIGGER: 0x07,
  ADMIN_LIST_USERS_REQUEST: 0x08,
  ADMIN_USER_DETAILS_REQUEST: 0x09,
  ADMIN_ASSIGN_DEVICE: 0x0a,
  ADMIN_UNASSIGN_DEVICE: 0x0b,
  ADMIN_REGISTER_DEVICE: 0x0c,
  ADMIN_UNREGISTER_DEVICE: 0x0d,
  RENAME_DEVICE: 0x0e,
  ADMIN_LIST_DEVICES_REQUEST: 0x0f,
  ADMIN_DEVICE_DETAILS_REQUEST: 0x10,
} as const;

export interface WireRegister {
  address: number; // uint16
  isDigital: boolean; // uint8 (0 or 1)
  value: number; // 0/1 if digital, else uint16 (0..65535)
}

export interface WireDevice {
  mac: string; // 16-char uppercase hex of uint64
  online: boolean;
  name: string;
}

export interface DecodedPacketHeader {
  code: number;
  length: number;
  payload: Uint8Array;
  raw: Uint8Array;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function macStringToBigInt(mac: string): bigint {
  const cleaned = mac.replace(/[^0-9a-fA-F]/g, '').padStart(16, '0').slice(0, 16);
  return BigInt('0x' + cleaned);
}

export function bigIntToMacString(val: bigint): string {
  return val.toString(16).toUpperCase().padStart(16, '0');
}

export function formatMacColon(mac: string): string {
  const clean = mac.replace(/[^0-9a-fA-F]/g, '').toUpperCase().padStart(16, '0').slice(0, 16);
  return clean.match(/.{1,2}/g)?.join(':') ?? clean;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function bytesToCompactHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export class BinaryWriter {
  private buf: number[] = [];

  writeUint8(v: number): void {
    this.buf.push(v & 0xff);
  }

  writeUint16BE(v: number): void {
    this.buf.push((v >>> 8) & 0xff, v & 0xff);
  }

  writeUint64BE(v: bigint): void {
    for (let shift = 56n; shift >= 0n; shift -= 8n) {
      this.buf.push(Number((v >> shift) & 0xffn));
    }
  }

  writeMac(mac: string): void {
    this.writeUint64BE(macStringToBigInt(mac));
  }

  writeBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      this.buf.push(bytes[i]);
    }
  }

  writeString(str: string): void {
    const encoded = textEncoder.encode(str);
    this.writeUint16BE(encoded.length);
    this.writeBytes(encoded);
  }

  writeRegister(reg: WireRegister): void {
    this.writeUint16BE(reg.address);
    this.writeUint8(reg.isDigital ? 1 : 0);
    if (reg.isDigital) {
      this.writeUint8(reg.value ? 1 : 0);
    } else {
      this.writeUint16BE(reg.value & 0xffff);
    }
  }

  writeRegisterArray(regs: WireRegister[]): void {
    const count = Math.min(255, regs.length);
    this.writeUint8(count);
    for (let i = 0; i < count; i++) {
      this.writeRegister(regs[i]);
    }
  }

  writeDevice(device: WireDevice): void {
    this.writeMac(device.mac);
    this.writeUint8(device.online ? 1 : 0);
    this.writeString(device.name);
  }

  writeDeviceArray(devices: WireDevice[]): void {
    const count = Math.min(255, devices.length);
    this.writeUint8(count);
    for (let i = 0; i < count; i++) {
      this.writeDevice(devices[i]);
    }
  }

  writeStringArray(strings: string[]): void {
    const count = Math.min(255, strings.length);
    this.writeUint8(count);
    for (let i = 0; i < count; i++) {
      this.writeString(strings[i]);
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

export class BinaryReader {
  private offset = 0;
  private view: DataView;

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  readUint8(): number {
    if (this.remaining < 1) throw new Error('Packet truncated reading uint8');
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readUint16BE(): number {
    if (this.remaining < 2) throw new Error('Packet truncated reading uint16');
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readUint64BE(): bigint {
    if (this.remaining < 8) throw new Error('Packet truncated reading uint64');
    const hi = BigInt(this.view.getUint32(this.offset, false));
    const lo = BigInt(this.view.getUint32(this.offset + 4, false));
    this.offset += 8;
    return (hi << 32n) | lo;
  }

  readMac(): string {
    return bigIntToMacString(this.readUint64BE());
  }

  readBytes(len: number): Uint8Array {
    if (this.remaining < len) throw new Error(`Packet truncated reading ${len} bytes`);
    const slice = this.bytes.slice(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readString(): string {
    const len = this.readUint16BE();
    const bytes = this.readBytes(len);
    return textDecoder.decode(bytes);
  }

  readRegister(): WireRegister {
    const address = this.readUint16BE();
    const isDigital = this.readUint8() === 1;
    const value = isDigital ? this.readUint8() : this.readUint16BE();
    return { address, isDigital, value };
  }

  readRegisterArray(): WireRegister[] {
    const count = this.readUint8();
    const arr: WireRegister[] = [];
    for (let i = 0; i < count; i++) {
      arr.push(this.readRegister());
    }
    return arr;
  }

  readDevice(): WireDevice {
    const mac = this.readMac();
    const online = this.readUint8() === 1;
    const name = this.readString();
    return { mac, online, name };
  }

  readDeviceArray(): WireDevice[] {
    const count = this.readUint8();
    const arr: WireDevice[] = [];
    for (let i = 0; i < count; i++) {
      arr.push(this.readDevice());
    }
    return arr;
  }

  readStringArray(): string[] {
    const count = this.readUint8();
    const arr: string[] = [];
    for (let i = 0; i < count; i++) {
      arr.push(this.readString());
    }
    return arr;
  }
}

export function encodePacket(code: number, buildPayload?: (w: BinaryWriter) => void): Uint8Array {
  const payloadWriter = new BinaryWriter();
  if (buildPayload) {
    buildPayload(payloadWriter);
  }
  const payload = payloadWriter.toUint8Array();
  const frame = new Uint8Array(3 + payload.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, code & 0xff);
  view.setUint16(1, payload.length, false);
  frame.set(payload, 3);
  return frame;
}

export function decodePacketHeader(raw: Uint8Array): DecodedPacketHeader {
  if (raw.length < 3) {
    throw new Error('Malformed packet: length < 3 bytes');
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const code = view.getUint8(0);
  const length = view.getUint16(1, false);
  if (raw.length !== 3 + length) {
    throw new Error(`Malformed packet: expected ${3 + length} bytes, got ${raw.length}`);
  }
  return {
    code,
    length,
    payload: raw.slice(3),
    raw,
  };
}

// Protocol packet name lookup for live wire inspector
export function describePacket(
  state: ConnectionState,
  direction: 'TX' | 'RX',
  code: number,
  perspective: 'web' | 'server' = 'web'
): string {
  const isClientbound =
    (perspective === 'web' && direction === 'RX') ||
    (perspective === 'server' && direction === 'TX');

  if (state === 0) {
    if (isClientbound) {
      if (code === AuthClientboundCode.CHALLENGE) return '0x00 Challenge';
      if (code === AuthClientboundCode.AUTH_RESPONSE) return '0x01 Auth Response';
    } else {
      if (code === AuthServerboundCode.PROTOCOL_VERSION) return '0x00 Protocol Version';
      if (code === AuthServerboundCode.CHALLENGE_RESPONSE) return '0x01 Challenge Response';
    }
    return `0x${code.toString(16).padStart(2, '0').toUpperCase()} Auth Unknown`;
  }

  if (isClientbound) {
    switch (code) {
      case DataClientboundCode.USER_INFO_RESPONSE:
        return '0x00 User Info Response';
      case DataClientboundCode.SUBSCRIBE_RELAY:
        return '0x01 Subscribe Relay';
      case DataClientboundCode.UNSUBSCRIBE_RELAY:
        return '0x02 Unsubscribe Relay';
      case DataClientboundCode.SENSOR_DUMP_RELAY:
        return '0x03 Sensor Dump Relay';
      case DataClientboundCode.SENSOR_DELTA_RELAY:
        return '0x04 Sensor Delta Relay';
      case DataClientboundCode.WRITE_RELAY:
        return '0x05 Write Relay';
      case DataClientboundCode.DEVICE_INFO_UPDATE:
        return '0x06 Device Info Update';
      case DataClientboundCode.WRITE_RESPONSE_RELAY:
        return '0x07 Write Response Relay';
      case DataClientboundCode.OTA_INFO:
        return '0x08 OTA Info';
      case DataClientboundCode.OTA_RELAY:
        return '0x09 OTA Relay';
      case DataClientboundCode.ADMIN_LIST_USERS_RESPONSE:
        return '0x0A Admin List Users Response';
      case DataClientboundCode.ADMIN_USER_DETAILS_RESPONSE:
        return '0x0B Admin User Details Response';
      case DataClientboundCode.ADMIN_DEVICE_REGISTERED_RESPONSE:
        return '0x0C Admin Device Registered';
      case DataClientboundCode.ADMIN_LIST_DEVICES_RESPONSE:
        return '0x0D Admin List Devices Response';
      case DataClientboundCode.ADMIN_DEVICE_DETAILS_RESPONSE:
        return '0x0E Admin Device Details Response';
    }
  } else {
    switch (code) {
      case DataServerboundCode.USER_INFO_REQUEST:
        return '0x00 User Info Request';
      case DataServerboundCode.SUBSCRIBE_REQUEST:
        return '0x01 Subscribe Request';
      case DataServerboundCode.UNSUBSCRIBE:
        return '0x02 Unsubscribe';
      case DataServerboundCode.SENSOR_DUMP:
        return '0x03 Sensor Dump';
      case DataServerboundCode.SENSOR_DELTA:
        return '0x04 Sensor Delta';
      case DataServerboundCode.WRITE_REQUEST:
        return '0x05 Write Request';
      case DataServerboundCode.WRITE_RESPONSE:
        return '0x06 Write Response';
      case DataServerboundCode.OTA_TRIGGER:
        return '0x07 OTA Trigger';
      case DataServerboundCode.ADMIN_LIST_USERS_REQUEST:
        return '0x08 Admin List Users Request';
      case DataServerboundCode.ADMIN_USER_DETAILS_REQUEST:
        return '0x09 Admin User Details Request';
      case DataServerboundCode.ADMIN_ASSIGN_DEVICE:
        return '0x0A Admin Assign Device';
      case DataServerboundCode.ADMIN_UNASSIGN_DEVICE:
        return '0x0B Admin Unassign Device';
      case DataServerboundCode.ADMIN_REGISTER_DEVICE:
        return '0x0C Admin Register Device';
      case DataServerboundCode.ADMIN_UNREGISTER_DEVICE:
        return '0x0D Admin Unregister Device';
      case DataServerboundCode.RENAME_DEVICE:
        return '0x0E Rename Device';
      case DataServerboundCode.ADMIN_LIST_DEVICES_REQUEST:
        return '0x0F Admin List Devices Request';
      case DataServerboundCode.ADMIN_DEVICE_DETAILS_REQUEST:
        return '0x10 Admin Device Details Request';
    }
  }
  return `0x${code.toString(16).padStart(2, '0').toUpperCase()} Data Unknown`;
}
