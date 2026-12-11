import { createFileRoute } from "@tanstack/react-router";

import { currentUser, fail, json } from "@/lib/auth.server";

/**
 * After a reload the cookie is the only evidence of a session, and the UI needs
 * to know whether to offer "sign in" or "unlock". Without this the client would
 * have to guess by calling the vault endpoint.
 */
export const Route = createFileRoute("/api/auth/session")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await currentUser(request);
        if (!user) return fail("unauthenticated", 401, "Sign in to sync.");
        return json({ username: user.username });
      },
    },
  },
});
