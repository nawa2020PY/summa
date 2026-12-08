import { NextRequest } from "next/server";

/** Block cross-site state-changing requests when Sec-Fetch-Site is present and not same-origin/none. */
export function assertSameSiteMutation(request: NextRequest) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new Response(JSON.stringify({ error: "Solicitud cruzada rechazada." }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
  }
}

export async function guardMutation(request: NextRequest) {
  try {
    assertSameSiteMutation(request);
  } catch (response) {
    if (response instanceof Response) return response;
    throw response;
  }
  return null;
}
