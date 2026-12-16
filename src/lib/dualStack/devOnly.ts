import { NextResponse } from "next/server";

/**
 * DualStack is a local content lab: it reads/writes `.tmp/plank-duo-*` and
 * spawns Python bakes. Never serve it outside `next dev`.
 * Returns a 404 response when not in development, otherwise null.
 */
export function dualStackDevOnly(): NextResponse | null {
  if (process.env.NODE_ENV === "development") return null;
  return NextResponse.json({ error: "not found" }, { status: 404 });
}
