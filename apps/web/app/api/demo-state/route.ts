import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { readDemoState, writeDemoState } from "@/lib/demo-store";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(readDemoState());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const updated = writeDemoState({
    preciosVisibles: typeof body.preciosVisibles === "boolean" ? body.preciosVisibles : undefined,
    whatsappVisible: typeof body.whatsappVisible === "boolean" ? body.whatsappVisible : undefined,
    inyeccionActiva: typeof body.inyeccionActiva === "boolean" ? body.inyeccionActiva : undefined,
  });
  revalidatePath("/demo-target");
  return NextResponse.json(updated);
}
