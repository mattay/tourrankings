import { describe, expect, test } from "bun:test";
import express from "express";
import errorHandler from "@server/middleware/errorHandler";

/**
 * Verifies that public responses never contain internal error details.
 */
describe("errorHandler", () => {
  test("returns a generic response and does not expose the error message", async () => {
    const app = express();
    app.get("/boom", () => {
      throw new Error("secret internal detail");
    });
    app.use(errorHandler);

    const server = app.listen(0);
    const { port } = server.address();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/boom`);
      expect(response.status).toBe(500);

      const body = await response.json();
      expect(body.error.message).toBe("An error occurred");
      expect(body.error.status).toBe(500);
      expect(JSON.stringify(body)).not.toContain("secret internal detail");
    } finally {
      server.close();
    }
  });
});
