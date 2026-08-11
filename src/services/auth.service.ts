import { createHmac } from "node:crypto";
import type { Request, Response } from "express";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";

import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import { createAuthClient } from "../lib/supabase.js";
import type { IdentityRepository } from "../repositories/identity.repository.js";
import type { UserIdentity } from "../types/identity.js";
import { clearAuthCookies, readAuthCookies, setAuthCookies } from "../utils/auth-cookies.js";

type AuthClientFactory = () => SupabaseClient;

interface AuditContext {
  requestId?: string;
  ip?: string;
  email?: string;
}

export class AuthService {
  constructor(
    private readonly identities: IdentityRepository,
    private readonly adminClient: SupabaseClient,
    private readonly clientFactory: AuthClientFactory = createAuthClient,
  ) {}

  async signIn(email: string, password: string, context: AuditContext) {
    const { data, error } = await this.clientFactory().auth.signInWithPassword({ email, password });
    if (error || !data.session || !data.user) {
      await this.audit("auth.login", "failure", context);
      throw new AppError("E-mail ou senha inválidos.", 401, "INVALID_CREDENTIALS");
    }
    await this.audit("auth.login", "success", context, data.user.id);
    return { session: data.session, identity: await this.toIdentity(data.user) };
  }

  async signUp(email: string, password: string, displayName: string, context: AuditContext) {
    const { data, error } = await this.clientFactory().auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error || !data.user) {
      await this.audit("auth.signup", "failure", context);
      throw new AppError(
        error?.message.toLowerCase().includes("already")
          ? "Não foi possível criar a conta com estes dados."
          : "Não foi possível criar a conta.",
        400,
        "SIGNUP_FAILED",
      );
    }
    await this.audit("auth.signup", "success", context, data.user.id);
    return {
      session: data.session,
      identity: await this.toIdentity(data.user),
      requiresEmailConfirmation: !data.session,
    };
  }

  async reauthenticate(userId: string, email: string | null, password: string, context: AuditContext) {
    if (!email) throw new AppError("Conta sem e-mail não pode confirmar esta ação.", 409, "REAUTH_EMAIL_REQUIRED");
    const { data, error } = await this.clientFactory().auth.signInWithPassword({ email, password });
    const valid = !error && data.user?.id === userId;
    await this.audit("auth.sensitive_action_reauthenticated", valid ? "success" : "failure", { ...context, email }, userId);
    if (!valid) throw new AppError("Confirmação de identidade inválida.", 401, "REAUTH_FAILED");
  }

  async requestRecovery(email: string, context: AuditContext) {
    const redirectTo = env.PUBLIC_BASE_URL
      ? `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/`
      : undefined;
    const { error } = await this.clientFactory().auth.resetPasswordForEmail(email, { redirectTo });
    await this.audit("auth.recovery_requested", error ? "failure" : "success", context);
    // Resposta deliberadamente estável para não enumerar contas.
  }

  async confirmRecovery(
    accessToken: string,
    refreshToken: string,
    password: string,
    context: AuditContext,
  ) {
    const client = this.clientFactory();
    const { data: established, error: sessionError } = await client.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (sessionError || !established.session || !established.user) {
      await this.audit("auth.recovery_completed", "failure", context);
      throw new AppError("Link de recuperação inválido ou expirado.", 409, "RECOVERY_INVALID");
    }
    const { data, error } = await client.auth.updateUser({ password });
    if (error || !data.user) {
      await this.audit("auth.recovery_completed", "failure", context, established.user.id);
      throw new AppError("Não foi possível atualizar a senha.", 400, "RECOVERY_FAILED");
    }
    await this.audit("auth.recovery_completed", "success", context, data.user.id);
    return { session: established.session, identity: await this.toIdentity(data.user) };
  }

  async resolveRequest(req: Request, res: Response): Promise<UserIdentity | null> {
    const { accessToken, refreshToken } = readAuthCookies(req);
    if (!accessToken && !refreshToken) return null;

    const client = this.clientFactory();
    if (accessToken) {
      const { data } = await client.auth.getUser(accessToken);
      if (data.user) return this.toIdentity(data.user);
    }

    if (!refreshToken) {
      clearAuthCookies(res);
      return null;
    }
    const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session || !data.user) {
      clearAuthCookies(res);
      return null;
    }
    setAuthCookies(res, data.session);
    return this.toIdentity(data.user);
  }

  async logout(req: Request, res: Response, context: AuditContext) {
    const { accessToken } = readAuthCookies(req);
    let userId: string | undefined;
    if (accessToken) {
      const { data } = await this.clientFactory().auth.getUser(accessToken);
      userId = data.user?.id;
      await this.adminClient.auth.admin.signOut(accessToken, "global").catch(() => undefined);
    }
    clearAuthCookies(res);
    await this.audit("auth.logout", "success", context, userId);
  }

  private async toIdentity(user: User): Promise<UserIdentity> {
    return {
      userId: user.id,
      email: user.email ?? null,
      displayName: await this.identities.getDisplayName(user.id),
    };
  }

  private async audit(
    eventType: string,
    outcome: "success" | "failure",
    context: AuditContext,
    userId?: string,
  ) {
    await this.identities.recordAuthEvent({
      userId,
      eventType,
      outcome,
      requestId: context.requestId,
      emailHash: context.email ? this.hash(context.email.trim().toLowerCase()) : undefined,
      ipHash: context.ip ? this.hash(context.ip) : undefined,
    });
  }

  private hash(value: string) {
    return createHmac("sha256", env.SETTINGS_ENCRYPTION_KEY).update(value).digest("hex");
  }
}
