import type { NextAuthConfig } from "next-auth";

import { authLogger } from "@/lib/auth-logger";

/**
 * Edge-safe Auth.js config — no Prisma/bcrypt imports. Used by proxy.ts, which
 * authorises routes from the JWT cookie alone.
 */
export default {
  trustHost: true,
  providers: [],
  // Without `error`, Auth.js draws its own error page, which answers 500 for a failed GitHub/Google callback.
  pages: { signIn: "/auth/v2/login", error: "/auth/v2/login" },
  session: { strategy: "jwt" },
  logger: authLogger,
  callbacks: {
    async jwt({ token, user }) {
      if (user?.id) {
        token.id = user.id;
        token.tv = user.tv ?? 0;
        token.demo = user.demo === true;
      }
      return token;
    },
    async session({ session, token }) {
      if (token?.id) session.user.id = token.id as string;
      if (typeof token?.tv === "number") session.user.tv = token.tv;
      session.user.demo = token?.demo === true;
      return session;
    },
  },
} satisfies NextAuthConfig;
