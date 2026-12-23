import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/sql.js";

/**
 * Playground simulators. `POST /simulators/:name` is the endpoint the
 * delivery engine POSTs to — behavior is read from the simulators table
 * at request time, so failures, delays and recovery are real backend
 * state controlled through the API, never frontend timers.
 */

export interface SimRow {
  name: string;
  mode: "ok" | "failing" | "slow";
  recovered: boolean;
  delay_ms: number;
}

export async function getSimulator(db: Db, name: string): Promise<SimRow | null> {
  const rows = await db<SimRow[]>`
    SELECT name, mode, recovered, delay_ms FROM simulators WHERE name = ${name}`;
  return rows[0] ?? null;
}

export function simulatorRoutes(app: FastifyInstance, db: Db): void {
  app.post("/simulators/:name", async (req, reply) => {
    const name = (req.params as { name: string }).name;
    const sim = await getSimulator(db, name);
    if (!sim) {
      return reply.status(404).send({ error: "Unknown simulator." });
    }
    if (sim.mode === "failing" && !sim.recovered) {
      return reply.status(500).send({ error: "simulated failure" });
    }
    if (sim.mode === "slow" && sim.delay_ms > 0) {
      await new Promise((r) => setTimeout(r, sim.delay_ms));
    }
    return { received: true, simulator: name };
  });

  app.get("/api/simulators", async () => {
    const rows = await db`
      SELECT s.name, s.mode, s.recovered, s.delay_ms,
             COALESCE((
               SELECT COUNT(*)::int FROM attempts a
               JOIN deliveries d ON d.id = a.delivery_id
               JOIN destinations dest ON dest.id = d.destination_id
               WHERE dest.name = s.name
             ), 0) AS attempts
      FROM simulators s ORDER BY s.name`;
    return rows.map((r) => ({
      id: r.name,
      name: r.name,
      mode: r.mode,
      recovered: r.recovered,
      delayMs: r.delay_ms,
      attempts: r.attempts,
      url: `/simulators/${r.name}`,
    }));
  });

  const ModeUpdate = z.object({
    recovered: z.boolean().optional(),
    mode: z.enum(["ok", "failing", "slow"]).optional(),
    delayMs: z.number().int().min(0).max(60_000).optional(),
  });

  app.post("/api/simulators/:name/mode", async (req, reply) => {
    const name = (req.params as { name: string }).name;
    const parsed = ModeUpdate.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Invalid simulator update." });
    }
    const { recovered, mode, delayMs } = parsed.data;
    const rows = await db`
      UPDATE simulators SET
        recovered = COALESCE(${recovered ?? null}, recovered),
        mode = COALESCE(${mode ?? null}, mode),
        delay_ms = COALESCE(${delayMs ?? null}, delay_ms)
      WHERE name = ${name} RETURNING name`;
    if (rows.length === 0) {
      return reply.status(404).send({ error: "Unknown simulator." });
    }
    return { ok: true };
  });
}
