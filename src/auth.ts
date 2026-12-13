import NextAuth from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { Provider } from "@auth/core/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { formatDbError, prisma } from "@/lib/db";
import bcrypt from "bcryptjs";
import { isAdminEmail, isAdminUser, syncUserAdminAccess } from "@/lib/admin-access";

const providers: Provider[] = [
  Credentials({
    name: "Credentials",
    credentials: {
      email: { label: "Email", type: "email" },
      password: { label: "Password", type: "password" },
    },
    authorize: async (credentials) => {
      const email = (credentials?.email as string | undefined)?.trim();
      const password = credentials?.password as string | undefined;
      if (!email || !password) return null;

      const normalizedEmail = email.toLowerCase();
      const user =
        (await prisma.user.findUnique({ where: { email } })) ??
        (normalizedEmail !== email
          ? await prisma.user.findUnique({ where: { email: normalizedEmail } })
          : null);
      if (!user?.passwordHash) return null;

      const isValid = await bcrypt.compare(password, user.passwordHash);
      if (!isValid) return null;

      const synced = await syncUserAdminAccess({
        id: user.id,
        email: user.email,
        role: user.role,
        isAdmin: user.isAdmin,
      });

      return {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        role: synced.role,
        isAdmin: synced.isAdmin,
      };
    },
  }),
];

const googleClientId =
  process.env.AUTH_GOOGLE_ID || process.env.GOOGLE_CLIENT_ID;
const googleClientSecret =
  process.env.AUTH_GOOGLE_SECRET || process.env.GOOGLE_CLIENT_SECRET;

if (googleClientId && googleClientSecret) {
  providers.push(
    Google({
      clientId: googleClientId,
      clientSecret: googleClientSecret,
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET || process.env.SESSION_SECRET,
  providers,
  adapter: PrismaAdapter(prisma),
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
    error: "/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.sub = user.id ?? token.sub;
        token.email = user.email ?? token.email;
      }

      if (token.sub) {
        const shouldLookupDb =
          Boolean(user) ||
          typeof token.role !== "string" ||
          typeof token.isAdmin !== "boolean" ||
          (isAdminEmail(token.email as string | undefined) &&
            (!token.isAdmin || token.role !== "ADMIN"));

        if (shouldLookupDb) {
          try {
            const dbUser = await prisma.user.findUnique({
              where: { id: token.sub },
              select: { id: true, email: true, role: true, isAdmin: true },
            });

            if (dbUser) {
              const synced = await syncUserAdminAccess(dbUser);
              token.email = dbUser.email;
              token.role = synced.role;
              token.isAdmin = synced.isAdmin;
            }
          } catch (error) {
            console.error("[auth] Failed to sync user role in jwt callback:", formatDbError(error));
          }
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        const resolvedEmail = session.user.email ?? (token.email as string | undefined) ?? null;
        const isAdmin = isAdminUser({
          email: resolvedEmail,
          role: token.role,
          isAdmin: token.isAdmin,
        });
        session.user.isAdmin = isAdmin;
        session.user.role = isAdmin ? "ADMIN" : (token.role ?? "USER");
      }
      return session;
    },
  },
});
