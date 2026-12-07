import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createMidiInputController,
  KEY_TO_MIDI_NOTE_MAP,
  LYRE_21_MIDI_NOTE_MAP,
  MIDI_MAPPING_MODES,
  MIDI_VELOCITY_CURVES,
} from '../utils/midiInputHandler';

const MIDI_INPUT_STORAGE_KEY = 'universe-rhythm-recorder-midi-input@1';

const DEFAULT_MIDI_SETTINGS = Object.freeze({
  enabled: true,
  deviceId: 'all',
  channel: 'all',
  mappingMode: 'chromatic',
  octaveShift: 0,
  transposeSemitones: 0,
  velocityCurve: 'linear',
  sustainEnabled: true,
  transportCc: 115,
});

function readStoredMidiSettings() {
  if (typeof window === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(MIDI_INPUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredMidiSettings(settings) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(MIDI_INPUT_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

/**
 * Bridge class-compliant USB/BLE Web MIDI input devices to the application's
 * sound modules, visual 21-key keyboard, practice matcher, and transport controls.
 */
export function useMidiInput({
  enabled: initialEnabled = true,
  onKeyActivate,
  onKeyDeactivate,
  onTransportToggle,
  onVolumeChange,
} = {}) {
  const [settings, setSettings] = useState(() => {
    const stored = readStoredMidiSettings();
    return {
      ...DEFAULT_MIDI_SETTINGS,
      ...stored,
      enabled: stored.enabled ?? initialEnabled,
    };
  });
  const [status, setStatus] = useState(() => {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      return 'unsupported';
    }
    return 'idle';
  });
  const [devices, setDevices] = useState([]);
  const [lastActivity, setLastActivity] = useState(null);
  const [activeNoteCount, setActiveNoteCount] = useState(0);
  const [sustainActive, setSustainActive] = useState(false);
  const [reconnectToken, setReconnectToken] = useState(0);

  const controllerRef = useRef(null);
  const midiAccessRef = useRef(null);
  const knownConnectedIdsRef = useRef(new Set());
  const simulatedTimersRef = useRef(new Map());

  const syncRuntimeStatus = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    setActiveNoteCount(controller.getActiveNotes().length);
    setSustainActive(controller.isSustainActive());
  }, []);

  if (!controllerRef.current) {
    controllerRef.current = createMidiInputController({
      initialSettings: settings,
      onKeyActivate: (key, meta) => {
        onKeyActivate?.(key, meta);
        syncRuntimeStatus();
      },
      onKeyDeactivate: (key, meta) => {
        onKeyDeactivate?.(key, meta);
        syncRuntimeStatus();
      },
      onTransportToggle,
      onVolumeChange,
      onMidiActivity: (activity) => {
        setLastActivity(activity);
        syncRuntimeStatus();
      },
    });
  }

  useEffect(() => {
    controllerRef.current?.setCallbacks({
      onKeyActivate: (key, meta) => {
        onKeyActivate?.(key, meta);
        syncRuntimeStatus();
      },
      onKeyDeactivate: (key, meta) => {
        onKeyDeactivate?.(key, meta);
        syncRuntimeStatus();
      },
      onTransportToggle,
      onVolumeChange,
      onMidiActivity: (activity) => {
        setLastActivity(activity);
        syncRuntimeStatus();
      },
    });
  }, [onKeyActivate, onKeyDeactivate, onTransportToggle, onVolumeChange, syncRuntimeStatus]);

  useEffect(() => {
    controllerRef.current?.updateSettings(settings);
    writeStoredMidiSettings(settings);
    syncRuntimeStatus();
  }, [settings, syncRuntimeStatus]);

  const updateSettings = useCallback((patchOrUpdater) => {
    setSettings((prev) => {
      const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(prev) : patchOrUpdater;
      return {
        ...prev,
        ...patch,
      };
    });
  }, []);

  const releaseAllNotes = useCallback(() => {
    simulatedTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    simulatedTimersRef.current.clear();
    const count = controllerRef.current?.releaseAllNotes() ?? 0;
    syncRuntimeStatus();
    return count;
  }, [syncRuntimeStatus]);

  const sendMidiMessage = useCallback((bytes, deviceMeta = { id: 'virtual-midi', name: 'Virtual MIDI Keyboard' }) => {
    const result = controllerRef.current?.handleMidiMessage(bytes, deviceMeta) ?? null;
    syncRuntimeStatus();
    return result;
  }, [syncRuntimeStatus]);

  const triggerSimulatedMidiNote = useCallback((midiNote = 60, rawVelocity = 108, durationMs = 320) => {
    const safeNote = Math.max(0, Math.min(127, Math.round(Number(midiNote) || 60)));
    const safeVel = Math.max(1, Math.min(127, Math.round(Number(rawVelocity) || 108)));
    const deviceMeta = { id: 'virtual-midi', name: '內建 MIDI 測試鍵盤' };

    const existingTimer = simulatedTimersRef.current.get(safeNote);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      simulatedTimersRef.current.delete(safeNote);
      controllerRef.current?.handleMidiMessage([0x80, safeNote, 0], deviceMeta);
    }

    const result = controllerRef.current?.handleMidiMessage([0x90, safeNote, safeVel], deviceMeta);
    syncRuntimeStatus();

    const timerId = window.setTimeout(() => {
      simulatedTimersRef.current.delete(safeNote);
      controllerRef.current?.handleMidiMessage([0x80, safeNote, 0], deviceMeta);
      syncRuntimeStatus();
    }, Math.max(80, Number(durationMs) || 320));

    simulatedTimersRef.current.set(safeNote, timerId);
    return result;
  }, [syncRuntimeStatus]);

  const reconnect = useCallback(() => {
    releaseAllNotes();
    setSettings((prev) => ({ ...prev, enabled: true }));
    setReconnectToken((prev) => prev + 1);
  }, [releaseAllNotes]);

  useEffect(() => {
    if (!settings.enabled) {
      releaseAllNotes();
      setStatus('disabled');
      return undefined;
    }

    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      setStatus('unsupported');
      return undefined;
    }

    let disposed = false;
    let access = null;
    setStatus('connecting');

    const attachInputs = () => {
      if (!access || disposed) return;
      const rawInputs = Array.from(access.inputs?.values?.() ?? []);
      const connectedInputs = rawInputs.filter((input) => input.state !== 'disconnected');
      const nextConnectedIds = new Set(connectedInputs.map((input) => String(input.id || input.name || 'default')));

      // Release any notes from devices that were just unplugged
      knownConnectedIdsRef.current.forEach((prevId) => {
        if (!nextConnectedIds.has(prevId)) {
          controllerRef.current?.releaseDeviceNotes(prevId);
        }
      });
      knownConnectedIdsRef.current = nextConnectedIds;

      connectedInputs.forEach((input) => {
        const deviceId = String(input.id || input.name || 'default');
        const deviceName = String(input.name || input.manufacturer || input.id || 'USB MIDI Device');
        input.onmidimessage = (event) => {
          controllerRef.current?.handleMidiMessage(event, {
            id: deviceId,
            name: deviceName,
          });
        };
      });

      const normalizedDevices = connectedInputs.map((input) => ({
        id: String(input.id || input.name || 'default'),
        name: String(input.name || input.id || 'USB MIDI Input'),
        manufacturer: String(input.manufacturer || ''),
        state: String(input.state || 'connected'),
      }));

      setDevices(normalizedDevices);
      setStatus(normalizedDevices.length > 0 ? 'connected' : 'waiting');
      syncRuntimeStatus();
    };

    navigator
      .requestMIDIAccess({ sysex: false })
      .then((midiAccess) => {
        if (disposed) return;
        access = midiAccess;
        midiAccessRef.current = midiAccess;
        attachInputs();
        access.onstatechange = (event) => {
          if (event?.port?.type === 'input' && event?.port?.state === 'disconnected') {
            const disconnectedId = String(event.port.id || event.port.name || 'default');
            controllerRef.current?.releaseDeviceNotes(disconnectedId);
          }
          attachInputs();
        };
      })
      .catch(() => {
        if (!disposed) {
          setStatus('denied');
        }
      });

    return () => {
      disposed = true;
      releaseAllNotes();
      if (access) {
        access.onstatechange = null;
        Array.from(access.inputs?.values?.() ?? []).forEach((input) => {
          input.onmidimessage = null;
        });
      }
    };
  }, [reconnectToken, releaseAllNotes, settings.enabled, syncRuntimeStatus]);

  useEffect(() => () => {
    simulatedTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    simulatedTimersRef.current.clear();
  }, []);

  const inputNames = useMemo(
    () => devices.map((device) => device.name),
    [devices],
  );

  return {
    status,
    devices,
    inputNames,
    settings,
    updateSettings,
    lastActivity,
    activeNoteCount,
    sustainActive,
    releaseAllNotes,
    reconnect,
    sendMidiMessage,
    triggerSimulatedMidiNote,
    midiNoteToKey: LYRE_21_MIDI_NOTE_MAP,
    keyToMidiNote: KEY_TO_MIDI_NOTE_MAP,
    mappingModes: MIDI_MAPPING_MODES,
    velocityCurves: MIDI_VELOCITY_CURVES,
  };
}

export default useMidiInput;
