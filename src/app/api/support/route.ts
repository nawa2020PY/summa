import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { internationalWhatsAppNumber, supportWhatsAppKey } from "@/lib/support-contact";

export async function GET() {
  const setting = await prisma.appSetting.findUnique({
    where: { key: supportWhatsAppKey },
    select: { value: true },
  });
  const number = setting?.value ?? "";
  return NextResponse.json({
    whatsapp: internationalWhatsAppNumber.test(number) ? number : "",
  }, { headers: { "Cache-Control": "no-store" } });
}
