import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { z } from "zod";
import { InvalidInputError } from "../core/errors.js";
import { processInvoice, type ProcessInvoiceDeps } from "../core/processInvoice.js";
import type { InvoiceRepository } from "../db/repository.js";
import { errorBody, failureStatus } from "./errors.js";

/** SPEC §7.1. */
const BODY_LIMIT_BYTES = 256 * 1024;

/** A caller-supplied X-Request-Id is reused only if it is short and plain. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/** Shape check only; content rules (length, empty text) are enforced by `processInvoice`. */
const ExtractionRequestSchema = z.union([
  z.strictObject({
    text: z.string(),
    source_name: z.string().optional(),
    external_id: z.string().optional(),
  }),
  z.string().transform((text) => ({ text })),
]);

const ExtractionParamsSchema = z.object({ id: z.string() });

export interface AppDependencies {
  readonly processDeps: ProcessInvoiceDeps;
  readonly repository: InvoiceRepository;
  /** Resolves when the database answers; rejects otherwise. */
  readonly checkDatabase: () => Promise<void>;
  readonly logger: FastifyServerOptions["logger"];
}

/** Builds the HTTP app (SPEC §7, §11.3). Handlers only parse, call core, store and map. */
export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger: deps.logger,
    bodyLimit: BODY_LIMIT_BYTES,
    requestIdHeader: false,
    genReqId: (request) => {
      const header = request.headers["x-request-id"];
      return typeof header === "string" && REQUEST_ID_PATTERN.test(header) ? header : randomUUID();
    },
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.setErrorHandler((error, request, reply) => {
    const statusCode = typeof error === "object" && error !== null && "statusCode" in error ? error.statusCode : undefined;
    if (statusCode === 413) {
      return reply.code(413).send(errorBody("PAYLOAD_TOO_LARGE", "Request body exceeds 256 KB.", request.id));
    }
    // Body parsing errors (bad JSON, unsupported content type, empty body).
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      const message = error instanceof Error ? error.message : "Invalid request.";
      return reply.code(400).send(errorBody("INVALID_REQUEST", message, request.id));
    }
    request.log.error({ err: error }, "Unhandled error");
    return reply.code(500).send(errorBody("INTERNAL", "Internal server error.", request.id));
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send(errorBody("NOT_FOUND", `Route ${request.method} ${request.url} not found.`, request.id)),
  );

  app.get("/health", async (request, reply) => {
    try {
      await deps.checkDatabase();
      return { status: "ok", database: "ok" };
    } catch (error) {
      request.log.warn({ err: error }, "Database health check failed");
      return reply.code(503).send({ status: "unavailable", database: "unavailable" });
    }
  });

  app.post("/v1/invoices/extractions", async (request, reply) => {
    const body = ExtractionRequestSchema.safeParse(request.body);
    if (!body.success) {
      const issues = body.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`);
      return reply.code(400).send(errorBody("INVALID_REQUEST", `Invalid request body: ${issues.join("; ")}`, request.id));
    }

    let outcome;
    try {
      outcome = await processInvoice(body.data, deps.processDeps);
    } catch (error) {
      if (error instanceof InvalidInputError) {
        const code = error.reason === "too_large" ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST";
        return reply.code(code === "PAYLOAD_TOO_LARGE" ? 413 : 400).send(errorBody(code, error.message, request.id));
      }
      throw error;
    }

    let stored;
    try {
      stored = await deps.repository.save(outcome);
    } catch (error) {
      // SPEC §9.2: never drop a result silently. The extracted result is logged; the invoice text is not.
      const result = outcome.kind === "processed" ? outcome.result : outcome.failure;
      request.log.error({ err: error, result, source_sha256: outcome.audit.sourceSha256 }, "Storing the result failed");
      return reply.code(500).send(errorBody("INTERNAL", "The result could not be stored.", request.id));
    }

    if (outcome.kind === "failed") {
      const { failure } = outcome;
      request.log.warn({ extraction_id: stored.id, error: failure.error }, "Extraction failed");
      return reply.code(failureStatus(failure)).send(errorBody(failure.error.code, failure.error.message, request.id));
    }
    return reply.code(201).send(stored);
  });

  app.get("/v1/invoices/extractions/:id", async (request, reply) => {
    const { id } = ExtractionParamsSchema.parse(request.params);
    const stored = await deps.repository.findById(id);
    if (stored === null) {
      return reply.code(404).send(errorBody("NOT_FOUND", "No extraction with this id.", request.id));
    }
    return stored;
  });

  return app;
}
