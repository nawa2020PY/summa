import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { rowsFromWorkbookBuffer } from "@/lib/marangatu-sheet";

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB

async function handlePost(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Formulario inválido" }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Falta el archivo" }, { status: 400 });
  }
  if (file.size <= 0) {
    return NextResponse.json({ error: "El archivo está vacío" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "La planilla supera el tamaño máximo (8 MB)." },
      { status: 400 },
    );
  }

  const name = file.name || "planilla.xlsx";
  const lower = name.toLowerCase();
  if (
    !lower.endsWith(".xlsx") &&
    !lower.endsWith(".xls") &&
    !lower.endsWith(".csv")
  ) {
    return NextResponse.json(
      { error: "Usá un archivo .xlsx, .xls o .csv." },
      { status: 400 },
    );
  }

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    if (!buf.length) {
      return NextResponse.json(
        { error: "El archivo está vacío o no se pudo leer." },
        { status: 400 },
      );
    }
    const rows = rowsFromWorkbookBuffer(buf);
    return NextResponse.json({
      fileName: name,
      rowCount: rows.length,
      rows,
    });
  } catch (e) {
    const message =
      e instanceof Error && e.message.trim()
        ? e.message
        : "No se pudo leer la planilla.";
    console.error("[marangatu/parse]", message, e);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export const POST = withCompanyAccess(handlePost);
