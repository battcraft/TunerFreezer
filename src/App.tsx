import { useState } from 'react';
import { useRefrigeratorClient } from './hooks/useRefrigeratorClient';
import { CONTROL_MODE_INFO, RegisterAddr, isCustomHardwareMap } from './protocol/registerMap';
import { formatMacColon } from './protocol/refrigeratorProtocol';
import { TelemetryCharts } from './components/TelemetryCharts';
import { PlantSchematic } from './components/PlantSchematic';
import { ControlWorkbench } from './components/ControlWorkbench';
import { AiTuningAgent } from './components/AiTuningAgent';
import { StepBodeLab } from './components/StepBodeLab';
import { ProtocolInspector } from './components/ProtocolInspector';
import { FleetAdminPanel } from './components/FleetAdminPanel';

type ActiveTab = 'loop' | 'step-lab' | 'protocol' | 'fleet';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('loop');
  const client = useRefrigeratorClient();

  const {
    wsUrl,
    setWsUrl,
    authToken,
    setAuthToken,
    espTestReport,
    registerBindings,
    updateRegisterBinding,
    resetRegisterBindings,
    connStatus,
    connState,
    authMessage,
    userEmail,
    isAdmin,
    devices,
    selectedMac,
    registers,
    telemetryHistory,
    latestTelemetry,
    metrics,
    packetLog,
    writeFeedback,
    otaInfo,
    adminUsers,
    adminSelectedUser,
    adminAllDevices,
    adminDeviceDetails,
    lastRegisteredSecret,
    connect,
    disconnect,
    runEsp32Test,
    subscribeToDevice,
    writeRegisters,
    writeParameters,
    renameDevice,
    triggerOta,
    fetchAdminUserDetails,
    fetchAdminDeviceDetails,
    registerDevice,
    unregisterDevice,
    assignDeviceToUser,
    unassignDeviceFromUser,
  } = client;

  const activeDevice = devices.find((d) => d.mac === selectedMac) ?? null;
  const connected = connStatus === 'connected' && connState === 1;
  const liveRegAddresses = Object.keys(registers).map(Number);
  const customHw = isCustomHardwareMap(registers);
  const hasUnboundCustomRegs =
    customHw && !registerBindings[RegisterAddr.PROCESS_TEMP];

  const toggleRunStop = () => {
    if (!connected || !latestTelemetry) {
      connect();
      return;
    }
    writeParameters({ systemRun: !latestTelemetry.systemRun });
  };

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100 flex flex-col">
      {/* Top Bar: Strictly 3 Zones */}
      <header className="border-b border-slate-800/90 bg-[#070B12] px-6 py-3.5 flex items-center justify-between gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('loop');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0"
        >
          CryoLoop Studio
        </a>

        <nav className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              { id: 'loop', label: 'Loop Control' },
              { id: 'step-lab', label: 'Step & Bode Lab' },
              { id: 'protocol', label: 'Protocol v1' },
              { id: 'fleet', label: 'Fleet Admin' },
            ] as Array<{ id: ActiveTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`text-sm font-medium pb-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'border-cyan-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={toggleRunStop}
            className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              !connected
                ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                : latestTelemetry?.systemRun
                ? 'bg-rose-500/20 border border-rose-500/60 text-rose-200 hover:bg-rose-500/30'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {!connected
              ? 'Connect Server'
              : latestTelemetry?.systemRun
              ? 'Stop Cooling Loop'
              : 'Start Cooling Loop'}
          </button>
        </div>
      </header>

      {/* Main Engineering Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-5 flex flex-col gap-5">
        {/* Workspace Telemetry & Device Selector Ribbon */}
        <section className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label htmlFor="device-select" className="text-xs text-slate-400 whitespace-nowrap">
                Active Unit
              </label>
              <select
                id="device-select"
                value={selectedMac ?? ''}
                onChange={(e) => e.target.value && subscribeToDevice(e.target.value)}
                className="bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-medium text-slate-100 focus:outline-none focus:border-cyan-500"
              >
                {devices.length === 0 ? (
                  <option value="">No ESP32 units available</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.mac} value={d.mac}>
                      {d.name} ({d.online ? 'Online' : 'Offline'})
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Unboxed Clean Metadata */}
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono">
              <span className={connected ? 'text-emerald-400' : 'text-amber-400'}>
                {connected ? '● Stream Live' : `○ ${connStatus}`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{activeDevice ? formatMacColon(activeDevice.mac) : 'No MAC'}</span>
              {userEmail && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{userEmail}</span>
                </>
              )}
              {otaInfo && otaInfo.currentVersion !== otaInfo.latestVersion && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={triggerOta}
                    className="text-amber-300 hover:underline"
                  >
                    OTA {otaInfo.currentVersion} → {otaInfo.latestVersion}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
            {writeFeedback && Date.now() - writeFeedback.ts < 8000 && (
              <span className={writeFeedback.fail > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                0x07 Write ACK: {writeFeedback.ok} OK
                {writeFeedback.fail > 0 ? `, ${writeFeedback.fail} Failed` : ''}
              </span>
            )}
            <span className="text-slate-400">
              Mode:{' '}
              <strong className="text-slate-100">
                {latestTelemetry ? CONTROL_MODE_INFO[latestTelemetry.mode].short : '—'}
              </strong>
            </span>
            <button
              type="button"
              disabled={!connected || espTestReport.running}
              onClick={() => {
                setActiveTab('protocol');
                runEsp32Test();
              }}
              className="px-2.5 py-1 rounded bg-[#080C14] border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/15 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {espTestReport.running ? 'Testing ESP32...' : 'Test ESP32 Loop'}
            </button>
          </div>
        </section>

        {/* Active Unit Stream & Custom Register Diagnostics */}
        {connected && activeDevice && (!activeDevice.online || liveRegAddresses.length === 0 || hasUnboundCustomRegs) && (
          <section className="bg-[#0C121D] border border-amber-500/40 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-amber-200">
              {!activeDevice.online ? (
                <span>
                  <strong className="font-mono">{activeDevice.name}</strong> is currently offline. Waiting for ESP32{' '}
                  <span className="font-mono">/v1</span> challenge-response handshake; dashboard telemetry will auto-start when it connects.
                </span>
              ) : liveRegAddresses.length === 0 ? (
                <span>
                  Subscribed to <strong className="font-mono">{activeDevice.name}</strong>, awaiting first{' '}
                  <span className="font-mono">0x03 Sensor Dump</span> or <span className="font-mono">0x04 Sensor Delta</span> frame from the ESP32.
                </span>
              ) : (
                <span>
                  Receiving custom register addresses from <strong className="font-mono">{activeDevice.name}</strong> outside default map{' '}
                  <span className="font-mono">0x0001–0x0103</span>. Map them to Process Temp / Setpoint in Protocol v1.
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {activeDevice.online && (
                <button
                  type="button"
                  onClick={() => subscribeToDevice(activeDevice.mac)}
                  className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700"
                >
                  Resubscribe
                </button>
              )}
              {hasUnboundCustomRegs && activeTab !== 'protocol' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('protocol')}
                  className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 hover:bg-amber-500/30"
                >
                  Map ESP32 Registers
                </button>
              )}
            </div>
          </section>
        )}

        {/* Primary KPI Strip */}
        <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Process Temp (PV)</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-cyan-400">
                {latestTelemetry ? latestTelemetry.processTemp.toFixed(2) : '—'}
              </span>
              <span className="text-xs text-slate-400">°C</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1">
              Target SP: {latestTelemetry ? `${latestTelemetry.setpointTemp.toFixed(2)} °C` : '—'}
            </div>
          </div>

          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Control Error (PV − SP)</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
              <span
                className={`text-2xl font-semibold ${
                  metrics.inTolerance ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {latestTelemetry
                  ? `${metrics.error >= 0 ? '+' : ''}${metrics.error.toFixed(2)}`
                  : '—'}
              </span>
              <span className="text-xs text-slate-400">°C</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1">
              {metrics.inTolerance ? 'Within Tolerance Band' : 'Tracking Setpoint'}
            </div>
          </div>

          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">EEV Valve Opening (OP)</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-emerald-400">
                {latestTelemetry ? latestTelemetry.valveOutput.toFixed(1) : '—'}
              </span>
              <span className="text-xs text-slate-400">%</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1">
              Comp: {latestTelemetry ? `${latestTelemetry.compressorLoad.toFixed(0)}%` : '—'}
            </div>
          </div>

          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Active PID Gains</div>
            <div className="mt-1.5 text-sm font-mono tabular-nums text-slate-100">
              {latestTelemetry
                ? `${latestTelemetry.kp.toFixed(1)} / ${latestTelemetry.ki.toFixed(3)} / ${latestTelemetry.kd.toFixed(1)}`
                : '—'}
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1.5">
              Kp / Ki / Kd
            </div>
          </div>

          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Step Overshoot</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-slate-100">
                {metrics.overshootPct.toFixed(1)}
              </span>
              <span className="text-xs text-slate-400">%</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1">
              Osc: {metrics.oscillationIndex} crossings
            </div>
          </div>

          <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Evaporator / Load</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-indigo-300">
                {latestTelemetry ? latestTelemetry.evapCoilTemp.toFixed(1) : '—'}
              </span>
              <span className="text-xs text-slate-400">°C</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1">
              Load: {latestTelemetry ? `${Math.round(latestTelemetry.heatLoadWatts)} W` : '—'}
            </div>
          </div>
        </section>

        {/* Active View Content */}
        {activeTab === 'loop' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Fixed-Proportion Tuning Column */}
            <div className="lg:col-span-4 xl:col-span-3">
              <ControlWorkbench
                telemetry={latestTelemetry}
                connected={connected}
                onWriteParams={writeParameters}
              />
            </div>

            {/* Right Telemetry Graphs, P&ID Schematic & AI Agent */}
            <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-5">
              <TelemetryCharts history={telemetryHistory} />
              <PlantSchematic telemetry={latestTelemetry} />
              <AiTuningAgent
                deviceName={activeDevice?.name ?? 'Refrigeration Unit'}
                telemetry={latestTelemetry}
                history={telemetryHistory}
                metrics={metrics}
                connected={connected}
                onApplyRecommendations={writeParameters}
              />
            </div>
          </div>
        )}

        {activeTab === 'step-lab' && (
          <StepBodeLab
            telemetry={latestTelemetry}
            history={telemetryHistory}
            metrics={metrics}
            connected={connected}
            onWriteParams={writeParameters}
          />
        )}

        {activeTab === 'protocol' && (
          <ProtocolInspector
            wsUrl={wsUrl}
            setWsUrl={setWsUrl}
            authToken={authToken}
            setAuthToken={setAuthToken}
            connStatus={connStatus}
            connState={connState}
            authMessage={authMessage}
            espTestReport={espTestReport}
            onRunEsp32Test={runEsp32Test}
            onConnect={connect}
            onDisconnect={disconnect}
            registers={registers}
            registerBindings={registerBindings}
            onUpdateRegisterBinding={updateRegisterBinding}
            onResetRegisterBindings={resetRegisterBindings}
            packetLog={packetLog}
            onWriteSingleRegister={(address, value) =>
              writeRegisters([{ address, value }], `Reg 0x${address.toString(16)} = ${value}`)
            }
          />
        )}

        {activeTab === 'fleet' && (
          <FleetAdminPanel
            isAdmin={isAdmin}
            devices={devices}
            selectedMac={selectedMac}
            otaInfo={otaInfo}
            adminUsers={adminUsers}
            adminSelectedUser={adminSelectedUser}
            adminAllDevices={adminAllDevices}
            adminDeviceDetails={adminDeviceDetails}
            lastRegisteredSecret={lastRegisteredSecret}
            onSelectDevice={subscribeToDevice}
            onRenameDevice={renameDevice}
            onTriggerOta={triggerOta}
            onRegisterDevice={registerDevice}
            onUnregisterDevice={unregisterDevice}
            onFetchDeviceDetails={fetchAdminDeviceDetails}
            onFetchUserDetails={fetchAdminUserDetails}
            onAssignDevice={assignDeviceToUser}
            onUnassignDevice={unassignDeviceFromUser}
          />
        )}
      </main>
    </div>
  );
}
