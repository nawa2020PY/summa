import { NextRequest, NextResponse } from "next/server";
import { destroyPlatformSession } from "@/lib/platform-session";
import { destroySession } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  await Promise.all([destroySession(), destroyPlatformSession()]);
  return NextResponse.json({ ok: true });
}
