import React, { useState } from 'react';
import { Cpu, Plus, Trash2, KeyRound, DownloadCloud, Edit3, Users } from 'lucide-react';
import { AdminDeviceDetails, AdminUserDetails, OtaInfoState } from '../hooks/useRefrigeratorClient';
import { WireDevice, formatMacColon } from '../protocol/refrigeratorProtocol';

interface FleetAdminPanelProps {
  isAdmin: boolean;
  devices: WireDevice[];
  selectedMac: string | null;
  otaInfo: OtaInfoState | null;
  adminUsers: string[];
  adminSelectedUser: AdminUserDetails | null;
  adminAllDevices: WireDevice[];
  adminDeviceDetails: AdminDeviceDetails | null;
  lastRegisteredSecret: { device: WireDevice; secretKeyHex: string } | null;
  onSelectDevice: (mac: string) => void;
  onRenameDevice: (mac: string, name: string) => void;
  onTriggerOta: () => void;
  onRegisterDevice: (mac: string, name: string) => void;
  onUnregisterDevice: (mac: string) => void;
  onFetchDeviceDetails: (mac: string) => void;
  onFetchUserDetails: (email: string) => void;
  onAssignDevice: (email: string, mac: string) => void;
  onUnassignDevice: (email: string, mac: string) => void;
}

export const FleetAdminPanel: React.FC<FleetAdminPanelProps> = ({
  isAdmin,
  devices,
  selectedMac,
  otaInfo,
  adminUsers,
  adminSelectedUser,
  adminAllDevices,
  adminDeviceDetails,
  lastRegisteredSecret,
  onSelectDevice,
  onRenameDevice,
  onTriggerOta,
  onRegisterDevice,
  onUnregisterDevice,
  onFetchDeviceDetails,
  onFetchUserDetails,
  onAssignDevice,
  onUnassignDevice,
}) => {
  const [newMac, setNewMac] = useState('A4CF12984B030003');
  const [newName, setNewName] = useState('Cryo Chamber Unit C');
  const [renameDraft, setRenameDraft] = useState('');
  const [assignEmail, setAssignEmail] = useState('shift.operator@cryoloop.io');

  const fleet = isAdmin && adminAllDevices.length > 0 ? adminAllDevices : devices;

  const handleRegister = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMac.trim() || !newName.trim()) return;
    onRegisterDevice(newMac.trim(), newName.trim());
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Fleet Roster & OTA Control */}
      <div className="lg:col-span-6 bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              ESP32 Refrigeration Fleet ({fleet.length})
            </h2>
          </div>
          {otaInfo && otaInfo.currentVersion !== otaInfo.latestVersion && (
            <button
              type="button"
              onClick={onTriggerOta}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 text-xs font-medium hover:bg-amber-500/30"
            >
              <DownloadCloud className="w-3.5 h-3.5" />
              Flash OTA {otaInfo.latestVersion}
            </button>
          )}
        </div>

        <div className="divide-y divide-slate-800/70">
          {fleet.map((dev) => {
            const isActive = dev.mac === selectedMac;
            return (
              <div key={dev.mac} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                    <span>{dev.name}</span>
                    <span className={dev.online ? 'text-xs text-emerald-400 font-mono' : 'text-xs text-slate-500 font-mono'}>
                      {dev.online ? '● Online' : '○ Offline'}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-400 mt-0.5">
                    MAC {formatMacColon(dev.mac)}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectDevice(dev.mac)}
                    className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                      isActive
                        ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                        : 'bg-[#080C14] border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {isActive ? 'Subscribed' : 'Subscribe'}
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => onFetchDeviceDetails(dev.mac)}
                        className="px-2.5 py-1 rounded bg-[#080C14] border border-slate-700 text-xs text-slate-300 hover:border-slate-500"
                      >
                        Key &amp; Info
                      </button>
                      <button
                        type="button"
                        onClick={() => onUnregisterDevice(dev.mac)}
                        className="p-1.5 rounded bg-[#080C14] border border-slate-800 text-rose-400 hover:border-rose-500/50"
                        title="Unregister device (0x0D)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Rename Active Device (0x0E) */}
        {selectedMac && (
          <div className="border-t border-slate-800/80 pt-3 flex items-center gap-2">
            <input
              type="text"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="New name for active ESP32..."
              className="flex-1 bg-[#080C14] border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={() => {
                if (renameDraft.trim()) {
                  onRenameDevice(selectedMac, renameDraft.trim());
                  setRenameDraft('');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 text-slate-200 text-xs font-medium hover:bg-slate-700"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Rename (0x0E)
            </button>
          </div>
        )}
      </div>

      {/* Right: Admin Device Provisioning (0x0C) & HMAC Key Inspection (0x0E) */}
      <div className="lg:col-span-6 flex flex-col gap-5">
        {isAdmin ? (
          <>
            <form
              onSubmit={handleRegister}
              className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-3"
            >
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-2.5">
                <KeyRound className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-slate-100">
                  Register New ESP32 &amp; Derive HMAC Secret Key (0x0C)
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-mono text-slate-400 mb-1">
                    eFuse MAC (8-byte Hex)
                  </label>
                  <input
                    type="text"
                    value={newMac}
                    onChange={(e) => setNewMac(e.target.value)}
                    className="w-full bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-slate-400 mb-1">
                    Device Name
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="w-full bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded bg-cyan-500/20 border border-cyan-500/50 text-cyan-100 text-xs font-semibold hover:bg-cyan-500/30"
              >
                <Plus className="w-3.5 h-3.5" />
                Provision Device &amp; Generate 32-Byte Secret
              </button>

              {lastRegisteredSecret && (
                <div className="p-3 rounded bg-[#080C14] border border-emerald-500/40 text-xs font-mono">
                  <div className="text-emerald-300 font-semibold">
                    Provisioned: {lastRegisteredSecret.device.name} ({lastRegisteredSecret.device.mac})
                  </div>
                  <div className="text-slate-400 mt-1 break-all">
                    HMAC Secret Key: <span className="text-amber-300">{lastRegisteredSecret.secretKeyHex}</span>
                  </div>
                </div>
              )}
            </form>

            {adminDeviceDetails && (
              <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-100">
                    {adminDeviceDetails.device.name} · Security &amp; Access
                  </h3>
                  <span className="text-xs font-mono text-slate-400">
                    FW {adminDeviceDetails.firmwareVersion}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-[#080C14] border border-slate-800 text-xs font-mono break-all">
                  <span className="text-slate-400">ESP32_Secret_Key: </span>
                  <span className="text-amber-300">{adminDeviceDetails.secretKeyHex}</span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="email"
                    value={assignEmail}
                    onChange={(e) => setAssignEmail(e.target.value)}
                    placeholder="Engineer email..."
                    className="flex-1 bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => onAssignDevice(assignEmail, adminDeviceDetails.device.mac)}
                    className="px-3 py-1.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs font-medium"
                  >
                    Assign (0x0A)
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  {adminDeviceDetails.assignedEmails.map((email) => (
                    <div
                      key={email}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#080C14] border border-slate-800/70 text-xs"
                    >
                      <span className="font-mono text-slate-300">{email}</span>
                      <button
                        type="button"
                        onClick={() => onUnassignDevice(email, adminDeviceDetails.device.mac)}
                        className="text-rose-400 hover:underline text-[11px]"
                      >
                        Unassign
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Admin User Directory */}
            {adminUsers.length > 0 && (
              <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-2.5">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-400" />
                  <h3 className="text-sm font-semibold text-slate-100">
                    Authorized Engineering Users (0x08)
                  </h3>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {adminUsers.map((email) => (
                    <button
                      key={email}
                      type="button"
                      onClick={() => onFetchUserDetails(email)}
                      className="px-2.5 py-1 rounded bg-[#080C14] border border-slate-800 text-xs font-mono text-slate-300 hover:border-cyan-500/40"
                    >
                      {email}
                    </button>
                  ))}
                </div>
                {adminSelectedUser && (
                  <div className="text-xs text-slate-400 font-mono mt-1">
                    {adminSelectedUser.email} · {adminSelectedUser.isAdmin ? 'Admin' : 'Operator'} ·{' '}
                    {adminSelectedUser.devices.length} linked unit(s)
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 text-xs text-slate-400">
            Connected as Standard Operator. Sign in with an Admin token to provision ESP32 HMAC keys or manage user assignments.
          </div>
        )}
      </div>
    </div>
  );
};
