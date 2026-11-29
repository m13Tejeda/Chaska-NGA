import fs from "fs";
import os from "os";
import path from "path";

export interface DemoTargetState {
  preciosVisibles: boolean;
  whatsappVisible: boolean;
  inyeccionActiva: boolean;
  cambios: number;
  updatedAt: string;
}

const STATE_FILE = path.join(os.tmpdir(), "chaski-demo-target-state.json");

const DEFAULT_STATE: DemoTargetState = {
  preciosVisibles: true,
  whatsappVisible: true,
  inyeccionActiva: false,
  cambios: 0,
  updatedAt: new Date().toISOString(),
};

export function readDemoState(): DemoTargetState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as Partial<DemoTargetState>;
      return {
        preciosVisibles: typeof parsed.preciosVisibles === "boolean" ? parsed.preciosVisibles : true,
        whatsappVisible: typeof parsed.whatsappVisible === "boolean" ? parsed.whatsappVisible : true,
        inyeccionActiva: typeof parsed.inyeccionActiva === "boolean" ? parsed.inyeccionActiva : false,
        cambios: typeof parsed.cambios === "number" ? parsed.cambios : 0,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : DEFAULT_STATE.updatedAt,
      };
    }
  } catch {
    // Fallback al estado inicial si el archivo temporal no es legible.
  }
  return { ...DEFAULT_STATE };
}

export function writeDemoState(patch: Partial<DemoTargetState>): DemoTargetState {
  const current = readDemoState();
  const next: DemoTargetState = {
    preciosVisibles: typeof patch.preciosVisibles === "boolean" ? patch.preciosVisibles : current.preciosVisibles,
    whatsappVisible: typeof patch.whatsappVisible === "boolean" ? patch.whatsappVisible : current.whatsappVisible,
    inyeccionActiva: typeof patch.inyeccionActiva === "boolean" ? patch.inyeccionActiva : current.inyeccionActiva,
    cambios: current.cambios + 1,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2), "utf8");
  return next;
}
