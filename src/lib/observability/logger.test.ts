import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLogger, runWithRequestContext, type LogRecord } from "./logger";

describe("structured logger", () => {
  it("correlates requestId via AsyncLocalStorage and redacts secrets", () => {
    const records: LogRecord[] = [];
    const logger = createLogger("test-scope", {
      minLevel: "debug",
      sink: (_level, line, record) => {
        assert.deepEqual(JSON.parse(line), record);
        records.push(record);
      },
    });

    runWithRequestContext(
      { requestId: "req-12345678", method: "POST", path: "/api/admin/users", role: "admin" },
      () => {
        logger.error("operation failed", {
          adminPassword: "super-secret-password",
          apiKey: "fred-key-123",
          dbUrl: "postgresql://app:mysecret@127.0.0.1:5432/finance",
          nested: { token: "tok_abc", ok: true },
          error: new Error("failed with postgresql://u:pw@host:5432/db"),
        });
      },
    );

    assert.equal(records.length, 1);
    const rec = records[0]!;
    assert.equal(rec.requestId, "req-12345678");
    assert.equal(rec.method, "POST");
    assert.equal(rec.path, "/api/admin/users");
    assert.equal(rec.adminPassword, "[REDACTED]");
    assert.equal(rec.apiKey, "[REDACTED]");
    assert.equal(rec.dbUrl, "postgresql://app:[REDACTED]@127.0.0.1:5432/finance");
    assert.deepEqual(rec.nested, { token: "[REDACTED]", ok: true });
    assert.match(String((rec.error as { message: string }).message), /postgresql:\/\/u:\[REDACTED\]@host:5432\/db/);
  });

  it("respects log level thresholds and handles circular references safely", () => {
    const records: LogRecord[] = [];
    const logger = createLogger("test-level", {
      minLevel: "warn",
      sink: (_level, _line, record) => records.push(record),
    });

    logger.debug("ignored");
    logger.info("ignored");
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    logger.warn("warned", { circular });

    assert.equal(records.length, 1);
    assert.equal(records[0]!.level, "warn");
    assert.deepEqual(records[0]!.circular, { a: 1, self: "[Circular]" });
  });
});
