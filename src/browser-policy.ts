import { z } from "zod";

// Configure schema construction before the browser entry imports contracts.
// The browser CSP allows WebAssembly compilation and blocks JavaScript eval.
z.config({ jitless: true });
