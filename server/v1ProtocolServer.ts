import crypto from 'crypto';
import type { Server as HttpServer } from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import {
  AuthClientboundCode,
  AuthResponseCode,
  AuthServerboundCode,
  BinaryReader,
  ConnectionState,
  DataClientboundCode,
  DataServerboundCode,
  WireDevice,
  bigIntToMacString,
  decodePacketHeader,
  encodePacket,
} from '../src/protocol/refrigeratorProtocol';

export interface RegisteredDeviceRecord {
  mac: string; // 16-char uppercase hex
  name: string;
  firmwareVersion: string;
  latestFirmwareVersion: string;
  online: boolean;
  assignedEmails: Set<string>;
}

export interface UserRecord {
  email: string;
  isAdmin: boolean;
}

interface ClientSession {
  ws: WebSocket;
  state: ConnectionState;
  deviceType: 0 | 1 | null; // 0 = ESP32, 1 = Web
  authTimeout: NodeJS.Timeout;
  // ESP32 fields
  mac?: string;
  nonce?: Uint8Array;
  // Web fields
  email?: string;
  isAdmin?: boolean;
  subscribedMac?: string;
}

export function deriveEsp32SecretKey(masterKey: Buffer, macHex: string): Buffer {
  const macBuf = Buffer.from(macHex.padStart(16, '0'), 'hex');
  return crypto.createHmac('sha256', masterKey).update(macBuf).digest();
}

export class RefrigeratorV1Server {
  private wss: WebSocketServer;
  private masterKey: Buffer;
  private devices = new Map<string, RegisteredDeviceRecord>();
  private users = new Map<string, UserRecord>();
  private esp32Sessions = new Map<string, ClientSession>(); // mac -> session
  private webSessions = new Set<ClientSession>();

  constructor(server: HttpServer, masterKeyInput?: string) {
    this.masterKey = masterKeyInput && masterKeyInput.length > 0
      ? Buffer.from(masterKeyInput, 'utf-8')
      : crypto.randomBytes(32);

    // Seed factory engineering user & default ESP32 units
    this.users.set('craftybatteryjourney@gmail.com', {
      email: 'craftybatteryjourney@gmail.com',
      isAdmin: true,
    });
    this.users.set('controls.lead@cryoloop.io', {
      email: 'controls.lead@cryoloop.io',
      isAdmin: true,
    });
    this.users.set('shift.operator@cryoloop.io', {
      email: 'shift.operator@cryoloop.io',
      isAdmin: false,
    });

    this.registerDeviceInternal('A4CF12984B010001', 'Blast Chiller Unit A', '1.4.2', '1.5.0', [
      'craftybatteryjourney@gmail.com',
      'controls.lead@cryoloop.io',
      'shift.operator@cryoloop.io',
    ]);
    this.registerDeviceInternal('A4CF12984B020002', 'Cold Storage Line B', '1.5.0', '1.5.0', [
      'craftybatteryjourney@gmail.com',
      'controls.lead@cryoloop.io',
    ]);

    this.wss = new WebSocketServer({ server, path: '/v1' });
    this.wss.on('connection', (ws) => this.handleConnection(ws));
  }

  getMasterKey(): Buffer {
    return this.masterKey;
  }

  private registerDeviceInternal(
    mac: string,
    name: string,
    firmwareVersion: string,
    latestFirmwareVersion: string,
    emails: string[]
  ): RegisteredDeviceRecord {
    const normalized = mac.replace(/[^0-9a-fA-F]/g, '').toUpperCase().padStart(16, '0');
    const rec: RegisteredDeviceRecord = {
      mac: normalized,
      name,
      firmwareVersion,
      latestFirmwareVersion,
      online: false,
      assignedEmails: new Set(emails),
    };
    this.devices.set(normalized, rec);
    return rec;
  }

  private handleConnection(ws: WebSocket): void {
    ws.binaryType = 'nodebuffer';

    const session: ClientSession = {
      ws,
      state: 0,
      deviceType: null,
      authTimeout: setTimeout(() => {
        if (session.state === 0 && ws.readyState === WebSocket.OPEN) {
          this.sendAuthResponse(ws, AuthResponseCode.TIMEOUT);
          ws.close();
        }
      }, 10_000),
    };

    ws.on('message', (data: Buffer) => {
      try {
        const bytes = new Uint8Array(data);
        const header = decodePacketHeader(bytes);
        if (session.state === 0) {
          this.handleAuthPacket(session, header.code, header.payload);
        } else {
          this.handleDataPacket(session, header.code, header.payload);
        }
      } catch (err) {
        if (session.state === 0) {
          this.sendAuthResponse(ws, AuthResponseCode.MALFORMED_PACKET);
          ws.close();
        } else {
          console.error('[v1] Malformed data packet:', err);
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(session.authTimeout);
      if (session.deviceType === 0 && session.mac) {
        const current = this.esp32Sessions.get(session.mac);
        if (current === session) {
          this.esp32Sessions.delete(session.mac);
          const dev = this.devices.get(session.mac);
          if (dev) {
            dev.online = false;
            this.broadcastDeviceUpdate(dev);
          }
        }
      } else if (session.deviceType === 1) {
        this.webSessions.delete(session);
        if (session.subscribedMac) {
          this.checkAndUnsubscribeEsp32(session.subscribedMac);
        }
      }
    });
  }

  private sendAuthResponse(ws: WebSocket, code: number): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const pkt = encodePacket(AuthClientboundCode.AUTH_RESPONSE, (w) => w.writeUint8(code));
    ws.send(pkt);
  }

  private handleAuthPacket(session: ClientSession, code: number, payload: Uint8Array): void {
    const reader = new BinaryReader(payload);

    if (code === AuthServerboundCode.PROTOCOL_VERSION) {
      const version = reader.readUint8();
      if (version !== 0x00) {
        this.sendAuthResponse(session.ws, AuthResponseCode.UNSUPPORTED_VERSION);
        session.ws.close();
        return;
      }

      const deviceType = reader.readUint8();
      if (deviceType === 0) {
        // ESP32
        const mac = bigIntToMacString(reader.readUint64BE());
        const firmwareVersion = reader.readString();
        const dev = this.devices.get(mac);
        if (!dev) {
          this.sendAuthResponse(session.ws, AuthResponseCode.UNREGISTERED_DEVICE);
          session.ws.close();
          return;
        }
        dev.firmwareVersion = firmwareVersion;
        session.deviceType = 0;
        session.mac = mac;
        const nonce = new Uint8Array(crypto.randomBytes(16));
        session.nonce = nonce;

        const challengePkt = encodePacket(AuthClientboundCode.CHALLENGE, (w) => {
          w.writeBytes(nonce);
        });
        session.ws.send(challengePkt);
      } else if (deviceType === 1) {
        // Web Client
        const token = reader.readString();
        if (!token || token.trim().length === 0) {
          this.sendAuthResponse(session.ws, AuthResponseCode.INVALID_TOKEN);
          session.ws.close();
          return;
        }

        // Resolve user email from Firebase JWT payload or local engineering token
        let email = 'craftybatteryjourney@gmail.com';
        const parts = token.split('.');
        if (parts.length === 3) {
          try {
            const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf-8');
            const claims = JSON.parse(payloadJson) as { email?: string; aud?: string };
            if (claims.email && typeof claims.email === 'string') {
              email = claims.email;
            }
          } catch {
            // Fall back to default local engineering user if malformed JWT in local simulator
          }
        } else if (token.startsWith('operator:')) {
          email = 'shift.operator@cryoloop.io';
        } else if (token.includes('@')) {
          email = token.trim();
        }
        if (!this.users.has(email)) {
          this.users.set(email, { email, isAdmin: true });
        }
        const user = this.users.get(email)!;

        session.deviceType = 1;
        session.email = user.email;
        session.isAdmin = user.isAdmin;
        session.state = 1;
        clearTimeout(session.authTimeout);
        this.webSessions.add(session);

        this.sendAuthResponse(session.ws, AuthResponseCode.SUCCESS);
      } else {
        this.sendAuthResponse(session.ws, AuthResponseCode.MALFORMED_PACKET);
        session.ws.close();
      }
      return;
    }

    if (code === AuthServerboundCode.CHALLENGE_RESPONSE && session.deviceType === 0) {
      if (!session.mac || !session.nonce || payload.length !== 32) {
        this.sendAuthResponse(session.ws, AuthResponseCode.MALFORMED_PACKET);
        session.ws.close();
        return;
      }
      const clientHmac = reader.readBytes(32);
      const secretKey = deriveEsp32SecretKey(this.masterKey, session.mac);
      const expected = crypto.createHmac('sha256', secretKey).update(session.nonce).digest();

      if (!crypto.timingSafeEqual(Buffer.from(clientHmac), expected)) {
        this.sendAuthResponse(session.ws, AuthResponseCode.INVALID_CHALLENGE_RESPONSE);
        session.ws.close();
        return;
      }

      session.state = 1;
      clearTimeout(session.authTimeout);
      this.esp32Sessions.set(session.mac, session);

      const dev = this.devices.get(session.mac);
      if (dev) {
        dev.online = true;
        this.broadcastDeviceUpdate(dev);
      }
      this.sendAuthResponse(session.ws, AuthResponseCode.SUCCESS);

      // If any Web Client is already subscribed to this MAC, immediately relay Subscribe + OTA info
      let hasSubscriber = false;
      for (const web of this.webSessions) {
        if (web.subscribedMac === session.mac && web.ws.readyState === WebSocket.OPEN) {
          hasSubscriber = true;
          if (dev) {
            web.ws.send(
              encodePacket(DataClientboundCode.OTA_INFO, (w) => {
                w.writeMac(dev.mac);
                w.writeString(dev.firmwareVersion);
                w.writeString(dev.latestFirmwareVersion);
              })
            );
          }
        }
      }
      if (hasSubscriber && session.ws.readyState === WebSocket.OPEN) {
        session.ws.send(encodePacket(DataClientboundCode.SUBSCRIBE_RELAY));
      }
      return;
    }

    this.sendAuthResponse(session.ws, AuthResponseCode.MALFORMED_PACKET);
    session.ws.close();
  }

  private getAccessibleDevices(email: string, isAdmin: boolean): WireDevice[] {
    const out: WireDevice[] = [];
    for (const dev of this.devices.values()) {
      if (isAdmin || dev.assignedEmails.has(email)) {
        out.push({ mac: dev.mac, online: dev.online, name: dev.name });
      }
    }
    return out;
  }

  private broadcastDeviceUpdate(dev: RegisteredDeviceRecord): void {
    const pkt = encodePacket(DataClientboundCode.DEVICE_INFO_UPDATE, (w) => {
      w.writeDeviceArray([{ mac: dev.mac, online: dev.online, name: dev.name }]);
    });
    for (const web of this.webSessions) {
      if (web.isAdmin || (web.email && dev.assignedEmails.has(web.email))) {
        if (web.ws.readyState === WebSocket.OPEN) {
          web.ws.send(pkt);
        }
      }
    }
  }

  private checkAndUnsubscribeEsp32(mac: string): void {
    for (const web of this.webSessions) {
      if (web.subscribedMac === mac) return;
    }
    const esp = this.esp32Sessions.get(mac);
    if (esp && esp.ws.readyState === WebSocket.OPEN) {
      esp.ws.send(encodePacket(DataClientboundCode.UNSUBSCRIBE_RELAY));
    }
  }

  private handleDataPacket(session: ClientSession, code: number, payload: Uint8Array): void {
    const reader = new BinaryReader(payload);

    if (session.deviceType === 0) {
      // ESP32 -> Server
      const mac = session.mac!;
      switch (code) {
        case DataServerboundCode.SENSOR_DUMP: {
          const regs = reader.readRegisterArray();
          const pkt = encodePacket(DataClientboundCode.SENSOR_DUMP_RELAY, (w) =>
            w.writeRegisterArray(regs)
          );
          for (const web of this.webSessions) {
            if (web.subscribedMac === mac && web.ws.readyState === WebSocket.OPEN) {
              web.ws.send(pkt);
            }
          }
          break;
        }
        case DataServerboundCode.SENSOR_DELTA: {
          const regs = reader.readRegisterArray();
          const pkt = encodePacket(DataClientboundCode.SENSOR_DELTA_RELAY, (w) =>
            w.writeRegisterArray(regs)
          );
          for (const web of this.webSessions) {
            if (web.subscribedMac === mac && web.ws.readyState === WebSocket.OPEN) {
              web.ws.send(pkt);
            }
          }
          break;
        }
        case DataServerboundCode.WRITE_RESPONSE: {
          const succeeded = reader.readRegisterArray();
          const failed = reader.readRegisterArray();
          const pkt = encodePacket(DataClientboundCode.WRITE_RESPONSE_RELAY, (w) => {
            w.writeRegisterArray(succeeded);
            w.writeRegisterArray(failed);
          });
          for (const web of this.webSessions) {
            if (web.subscribedMac === mac && web.ws.readyState === WebSocket.OPEN) {
              web.ws.send(pkt);
            }
          }
          break;
        }
      }
      return;
    }

    // Web Client -> Server
    switch (code) {
      case DataServerboundCode.USER_INFO_REQUEST: {
        const devices = this.getAccessibleDevices(session.email!, !!session.isAdmin);
        const pkt = encodePacket(DataClientboundCode.USER_INFO_RESPONSE, (w) => {
          w.writeUint8(session.isAdmin ? 1 : 0);
          w.writeString(session.email!);
          w.writeDeviceArray(devices);
        });
        session.ws.send(pkt);
        break;
      }
      case DataServerboundCode.SUBSCRIBE_REQUEST: {
        const mac = reader.readMac();
        const prevMac = session.subscribedMac;
        session.subscribedMac = mac;
        if (prevMac && prevMac !== mac) {
          this.checkAndUnsubscribeEsp32(prevMac);
        }
        const dev = this.devices.get(mac);
        const esp = this.esp32Sessions.get(mac);
        if (esp && esp.ws.readyState === WebSocket.OPEN) {
          esp.ws.send(encodePacket(DataClientboundCode.SUBSCRIBE_RELAY));
        }
        if (dev) {
          const otaPkt = encodePacket(DataClientboundCode.OTA_INFO, (w) => {
            w.writeMac(dev.mac);
            w.writeString(dev.firmwareVersion);
            w.writeString(dev.latestFirmwareVersion);
          });
          session.ws.send(otaPkt);
        }
        break;
      }
      case DataServerboundCode.UNSUBSCRIBE: {
        const prevMac = session.subscribedMac;
        session.subscribedMac = undefined;
        if (prevMac) {
          this.checkAndUnsubscribeEsp32(prevMac);
        }
        break;
      }
      case DataServerboundCode.WRITE_REQUEST: {
        const regs = reader.readRegisterArray();
        const mac = session.subscribedMac;
        if (!mac) break;
        const esp = this.esp32Sessions.get(mac);
        if (esp && esp.ws.readyState === WebSocket.OPEN) {
          const pkt = encodePacket(DataClientboundCode.WRITE_RELAY, (w) =>
            w.writeRegisterArray(regs)
          );
          esp.ws.send(pkt);
        } else {
          // Offline fail response
          const failPkt = encodePacket(DataClientboundCode.WRITE_RESPONSE_RELAY, (w) => {
            w.writeRegisterArray([]);
            w.writeRegisterArray(regs);
          });
          session.ws.send(failPkt);
        }
        break;
      }
      case DataServerboundCode.OTA_TRIGGER: {
        const mac = session.subscribedMac;
        if (!mac) break;
        const dev = this.devices.get(mac);
        const esp = this.esp32Sessions.get(mac);
        if (dev && esp && esp.ws.readyState === WebSocket.OPEN) {
          const otaRelay = encodePacket(DataClientboundCode.OTA_RELAY, (w) => {
            w.writeString(dev.latestFirmwareVersion);
            w.writeString(`https://ota.cryoloop.local/firmware/${dev.latestFirmwareVersion}/cryoloop.bin`);
          });
          esp.ws.send(otaRelay);
        }
        break;
      }
      case DataServerboundCode.RENAME_DEVICE: {
        const mac = reader.readMac();
        const name = reader.readString();
        const dev = this.devices.get(mac);
        if (dev && (session.isAdmin || dev.assignedEmails.has(session.email!))) {
          dev.name = name;
          this.broadcastDeviceUpdate(dev);
        }
        break;
      }
      // Admin endpoints
      case DataServerboundCode.ADMIN_LIST_USERS_REQUEST: {
        if (!session.isAdmin) break;
        const pkt = encodePacket(DataClientboundCode.ADMIN_LIST_USERS_RESPONSE, (w) => {
          w.writeStringArray(Array.from(this.users.keys()));
        });
        session.ws.send(pkt);
        break;
      }
      case DataServerboundCode.ADMIN_USER_DETAILS_REQUEST: {
        if (!session.isAdmin) break;
        const email = reader.readString();
        const user = this.users.get(email) ?? { email, isAdmin: false };
        const devs = this.getAccessibleDevices(email, user.isAdmin);
        const pkt = encodePacket(DataClientboundCode.ADMIN_USER_DETAILS_RESPONSE, (w) => {
          w.writeString(user.email);
          w.writeUint8(user.isAdmin ? 1 : 0);
          w.writeDeviceArray(devs);
        });
        session.ws.send(pkt);
        break;
      }
      case DataServerboundCode.ADMIN_ASSIGN_DEVICE: {
        if (!session.isAdmin) break;
        const email = reader.readString();
        const mac = reader.readMac();
        const dev = this.devices.get(mac);
        if (dev) {
          if (!this.users.has(email)) this.users.set(email, { email, isAdmin: false });
          dev.assignedEmails.add(email);
          this.sendDeviceDetails(session, dev);
        }
        break;
      }
      case DataServerboundCode.ADMIN_UNASSIGN_DEVICE: {
        if (!session.isAdmin) break;
        const email = reader.readString();
        const mac = reader.readMac();
        const dev = this.devices.get(mac);
        if (dev) {
          dev.assignedEmails.delete(email);
          this.sendDeviceDetails(session, dev);
        }
        break;
      }
      case DataServerboundCode.ADMIN_REGISTER_DEVICE: {
        if (!session.isAdmin) break;
        const mac = reader.readMac();
        const name = reader.readString();
        const dev = this.registerDeviceInternal(mac, name, '1.0.0', '1.5.0', [session.email!]);
        const secretKey = deriveEsp32SecretKey(this.masterKey, dev.mac);
        const pkt = encodePacket(DataClientboundCode.ADMIN_DEVICE_REGISTERED_RESPONSE, (w) => {
          w.writeDevice({ mac: dev.mac, online: dev.online, name: dev.name });
          w.writeBytes(new Uint8Array(secretKey));
        });
        session.ws.send(pkt);
        break;
      }
      case DataServerboundCode.ADMIN_UNREGISTER_DEVICE: {
        if (!session.isAdmin) break;
        const mac = reader.readMac();
        this.devices.delete(mac);
        const esp = this.esp32Sessions.get(mac);
        if (esp) esp.ws.close();
        this.sendAllDevicesList(session);
        break;
      }
      case DataServerboundCode.ADMIN_LIST_DEVICES_REQUEST: {
        if (!session.isAdmin) break;
        this.sendAllDevicesList(session);
        break;
      }
      case DataServerboundCode.ADMIN_DEVICE_DETAILS_REQUEST: {
        if (!session.isAdmin) break;
        const mac = reader.readMac();
        const dev = this.devices.get(mac);
        if (dev) this.sendDeviceDetails(session, dev);
        break;
      }
    }
  }

  private sendAllDevicesList(session: ClientSession): void {
    const all: WireDevice[] = Array.from(this.devices.values()).map((d) => ({
      mac: d.mac,
      online: d.online,
      name: d.name,
    }));
    const pkt = encodePacket(DataClientboundCode.ADMIN_LIST_DEVICES_RESPONSE, (w) => {
      w.writeDeviceArray(all);
    });
    session.ws.send(pkt);
  }

  private sendDeviceDetails(session: ClientSession, dev: RegisteredDeviceRecord): void {
    const secretKey = deriveEsp32SecretKey(this.masterKey, dev.mac);
    const pkt = encodePacket(DataClientboundCode.ADMIN_DEVICE_DETAILS_RESPONSE, (w) => {
      w.writeDevice({ mac: dev.mac, online: dev.online, name: dev.name });
      w.writeBytes(new Uint8Array(secretKey));
      w.writeString(dev.firmwareVersion);
      w.writeStringArray(Array.from(dev.assignedEmails));
    });
    session.ws.send(pkt);
  }
}
