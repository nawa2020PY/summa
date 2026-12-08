import { NextRequest, NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  await destroySession();
  return NextResponse.json({ ok: true });
}
