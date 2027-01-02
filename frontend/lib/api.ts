// Thin fetch wrapper around the Laravel API. Every response uses the
// { success, data } / { success, message, errors } envelope from the backend.

import { getToken, saveToken } from "./auth";

const BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000/api/v1";

// Keep the session alive: if an authenticated request comes back 401 (the access
// token expired), silently exchange the still-valid token for a fresh one at
// /auth/refresh and retry — so the user stays logged in until they log out,
// without ever seeing a re-login. Concurrent 401s share one refresh.
let refreshPromise: Promise<string | null> | null = null;
async function refreshAccessToken(): Promise<string | null> {
  const token = getToken();
  if (!token) return null;
  if (!refreshPromise) {
    refreshPromise = fetch(`${BASE}/auth/refresh`, {
      method: "POST",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      cache: "no-store",
    })
      .then(async (res) => {
        const j = await res.json().catch(() => null);
        const fresh = j?.data?.token;
        if (res.ok && fresh) { saveToken(fresh); return fresh as string; }
        return null;
      })
      .catch(() => null)
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export type ApiError = {
  message: string;
  errors?: Record<string, string[]>;
  status: number;
  /** Backend error code, e.g. "plan_required" | "feature_not_included". */
  code?: string;
};

// Error codes the backend returns when a PAID action is attempted without a
// qualifying plan. We surface these as a global "Upgrade" prompt so any gated
// action triggers it without per-call wiring.
const UPGRADE_CODES = new Set(["plan_required", "feature_not_included"]);

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {}
): Promise<T> {
  const doFetch = (token?: string | null) => fetch(`${BASE}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  let res = await doFetch(options.token);

  // Access token expired → refresh once and retry (authenticated calls only,
  // never the refresh call itself to avoid a loop).
  if (res.status === 401 && options.token && !path.startsWith("/auth/refresh")) {
    const fresh = await refreshAccessToken();
    if (fresh) res = await doFetch(fresh);
  }

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // non-JSON response
  }

  if (!res.ok || (json && json.success === false)) {
    const err: ApiError = {
      message: json?.message ?? `Request failed (${res.status})`,
      errors: json?.errors,
      status: res.status,
      code: json?.code,
    };
    // A paid feature was hit without a qualifying plan → ask the shell to show
    // the upgrade prompt. Only for ACTIONS the user took (POST/PUT/PATCH/DELETE),
    // never for page-load reads (GET), so just viewing a dashboard never nags —
    // the prompt appears only when they actually use a paid feature.
    const method = (options.method ?? "GET").toUpperCase();
    if (err.code && UPGRADE_CODES.has(err.code) && method !== "GET" && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("eydia:upgrade", { detail: { code: err.code, message: err.message } }));
    }
    throw err;
  }

  return json.data as T;
}

export const api = {
  register: (body: {
    company_name: string;
    name: string;
    email: string;
    password: string;
    password_confirmation: string;
    phone?: string;
    source?: string;
  }) => request<AuthPayload>("/auth/register", { method: "POST", body }),

  login: (body: { email: string; password: string }) =>
    request<AuthPayload>("/auth/login", { method: "POST", body }),

  requestOtp: (body: { phone: string; register?: boolean }) =>
    request<{ message: string; dev_code?: string }>("/auth/otp/request", { method: "POST", body }),

  verifyOtp: (body: { phone: string; code: string; register?: boolean; source?: string }) =>
    request<AuthPayload>("/auth/otp/verify", { method: "POST", body }),

  me: (token: string) => request<{ user: User }>("/auth/me", { token }),

  updateProfile: (token: string, body: { name?: string; email?: string; phone?: string; address?: string; avatar_url?: string | null }) =>
    request<{ user: User }>("/auth/profile", { method: "PUT", body, token }),

  changePassword: (token: string, body: { current_password?: string; password: string; password_confirmation: string }) =>
    request<{ message: string }>("/auth/change-password", { method: "POST", body, token }),

  ping: (token: string) => request<{ pong: boolean; tenant_id: number }>("/ping", { token }),

  // Public pricing for the marketing landing page (no auth).
  publicPlans: () => request<{ plans: PublicPlan[]; offer: PricingOffer; gst_rate: number }>("/public/plans"),
  publicClients: () => request<{ clients: PublicClient[] }>("/public/clients"),
  publicWork: () => request<{ items: PublicWorkItem[] }>("/public/work"),
  // Public website / footer contact details (no auth).
  publicSiteSettings: () => request<{ site_settings: SiteSettings }>("/public/site-settings"),

  health: () => request<{ status: string }>("/health"),

  whatsapp: {
    config: (token: string) => request<WaConfig>("/whatsapp/config", { token }),
    numbers: (token: string) => request<{ numbers: WaNumber[] }>("/whatsapp/numbers", { token }),
    connectManual: (
      token: string,
      body: {
        waba_id: string;
        phone_number_id: string;
        display_phone_number: string;
        access_token: string;
        name?: string;
      }
    ) => request<{ number: WaNumber }>("/whatsapp/connect-manual", { method: "POST", body, token }),
    embeddedSignup: (
      token: string,
      body: { code: string; waba_id: string; phone_number_id: string | null }
    ) => request<{ account: unknown; numbers_count?: number; message?: string }>("/whatsapp/embedded-signup", { method: "POST", body, token }),
    sync: (token: string, id: string) =>
      request<{ number: WaNumber }>(`/whatsapp/numbers/${id}/sync`, { method: "POST", token }),
    refreshNumbers: (token: string) =>
      request<{ added: number; message: string }>("/whatsapp/numbers/refresh", { method: "POST", token }),
    sendTest: (
      token: string,
      id: string,
      body: { to: string; type?: "template" | "text"; body?: string; template?: string; language?: string }
    ) => request<{ wamid: string | null; to: string }>(`/whatsapp/numbers/${id}/send-test`, { method: "POST", body, token }),
    register: (token: string, id: string, pin: string) =>
      request<{ number: WaNumber }>(`/whatsapp/numbers/${id}/register`, { method: "POST", body: { pin }, token }),
    subscribeApp: (token: string, id: string) =>
      request<{ message: string }>(`/whatsapp/numbers/${id}/subscribe-app`, { method: "POST", token }),
    updateToken: (token: string, id: string, access_token: string) =>
      request<{ message: string }>(`/whatsapp/numbers/${id}/token`, { method: "PUT", body: { access_token }, token }),
    disconnect: (token: string, id: string) =>
      request<{ message: string }>(`/whatsapp/numbers/${id}`, { method: "DELETE", token }),
    accountHealth: (token: string) =>
      request<WaAccountHealth>("/whatsapp/account-health", { token }),
  },

  contacts: {
    list: (token: string, params?: { search?: string; tag?: string; hot?: boolean; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set("search", params.search);
      if (params?.tag) qs.set("tag", params.tag);
      if (params?.hot) qs.set("hot", "1");
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ contacts: ContactItem[]; meta: PaginationMeta }>(
        `/contacts${q ? `?${q}` : ""}`, { token }
      );
    },
    get: (token: string, id: string) =>
      request<{ contact: ContactItem }>(`/contacts/${id}`, { token }),
    create: (token: string, body: { phone: string; name?: string; email?: string; company?: string; tag_list?: string }) =>
      request<{ contact: ContactItem }>("/contacts", { method: "POST", body, token }),
    update: (token: string, id: string, body: Record<string, unknown>) =>
      request<{ contact: ContactItem }>(`/contacts/${id}`, { method: "PUT", body, token }),
    // Remove a contact from the Hot List (strips the "Hot" tag + clears the AI score).
    unhot: (token: string, id: string) =>
      request<{ contact: ContactItem }>(`/contacts/${id}/unhot`, { method: "POST", token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/contacts/${id}`, { method: "DELETE", token }),
    import: (token: string, contacts: { phone: string; name?: string; email?: string; company?: string; tag_list?: string }[]) =>
      request<{ created: number; updated: number; skipped: number; total: number }>("/contacts/import", { method: "POST", body: { contacts }, token }),
  },

  tags: {
    list: (token: string) =>
      request<{ tags: TagItem[] }>("/tags", { token }),
    create: (token: string, name: string, color?: string) =>
      request<{ tag: TagItem }>("/tags", { method: "POST", body: { name, color }, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/tags/${id}`, { method: "DELETE", token }),
  },

  templates: {
    list: (token: string, params?: { search?: string; status?: string; category?: string }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set("search", params.search);
      if (params?.status) qs.set("status", params.status);
      if (params?.category) qs.set("category", params.category);
      const q = qs.toString();
      return request<{ templates: TemplateItem[]; meta: PaginationMeta }>(
        `/templates${q ? `?${q}` : ""}`, { token }
      );
    },
    get: (token: string, id: string) =>
      request<{ template: TemplateItem }>(`/templates/${id}`, { token }),
    sync: (token: string) =>
      request<{ message: string; synced: number }>("/templates/sync", { method: "POST", token }),
    uploadSample: async (token: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${BASE}/templates/upload-sample`, {
        method: "POST",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Upload failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { header_handle: string };
    },
    create: (token: string, body: TemplateCreateBody) =>
      request<{ template: TemplateItem; message: string }>("/templates", { method: "POST", body, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/templates/${id}`, { method: "DELETE", token }),
  },

  blacklist: {
    list: (token: string, params?: { search?: string; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set("search", params.search);
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ entries: BlacklistItem[]; meta: PaginationMeta }>(`/blacklist${q ? `?${q}` : ""}`, { token });
    },
    add: (token: string, body: { phone: string; name?: string; reason?: string }) =>
      request<{ entry: BlacklistItem }>("/blacklist", { method: "POST", body, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/blacklist/${id}`, { method: "DELETE", token }),
  },

  bulk: {
    list: (token: string, page?: number) => {
      const qs = page ? `?page=${page}` : "";
      return request<{ bulk_sends: BulkSend[]; meta: { current_page: number; last_page: number; total: number } }>(
        `/whatsapp/bulk-sends${qs}`, { token }
      );
    },
    get: (token: string, id: string) =>
      request<{ bulk_send: BulkSendDetail }>(`/whatsapp/bulk-sends/${id}`, { token }),
    send: (token: string, body: { numbers: string[]; template: string; language?: string; variables?: string[]; header_media_url?: string; header_media_id?: string }) =>
      request<{ bulk_send: BulkSendDetail }>("/whatsapp/bulk-send", { method: "POST", body, token }),
    retry: (token: string, id: string) =>
      request<{ bulk_send: BulkSendDetail }>(`/whatsapp/bulk-sends/${id}/retry`, { method: "POST", token }),
    uploadHeader: async (token: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${BASE}/whatsapp/bulk-send/upload-header`, {
        method: "POST",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Upload failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { media_id: string };
    },
  },

  inbox: {
    conversations: (token: string, params?: { status?: string; search?: string; page?: number; per_page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set("status", params.status);
      if (params?.search) qs.set("search", params.search);
      if (params?.page) qs.set("page", String(params.page));
      if (params?.per_page) qs.set("per_page", String(params.per_page));
      // Web inbox keeps hot leads on top (backend defaults to newest-first for the app).
      qs.set("sort", "hot");
      const q = qs.toString();
      return request<{ conversations: Conversation[]; meta: { current_page: number; last_page: number; total: number; account_block?: WhatsAppAccountBlock | null } }>(
        `/whatsapp/conversations${q ? `?${q}` : ""}`, { token }
      );
    },
    messages: (token: string, conversationId: string, cursor?: string) => {
      const qs = cursor ? `?cursor=${cursor}` : "";
      return request<{ messages: InboxMessage[]; next_cursor: string | null; has_more: boolean }>(
        `/whatsapp/conversations/${conversationId}/messages${qs}`, { token }
      );
    },
    markRead: (token: string, conversationId: string) =>
      request<{ message: string }>(`/whatsapp/conversations/${conversationId}/mark-read`, { method: "POST", token }),
    send: (token: string, conversationId: string, body: { type?: "text" | "template"; body?: string; template?: string; language?: string }) =>
      request<{ message: InboxMessage }>(`/whatsapp/conversations/${conversationId}/send`, { method: "POST", body, token }),
    sendMedia: async (token: string, conversationId: string, file: File, mediaType: string, caption?: string) => {
      const form = new FormData();
      form.append("file", file);
      form.append("media_type", mediaType);
      if (caption) form.append("caption", caption);
      const res = await fetch(`${BASE}/whatsapp/conversations/${conversationId}/send-media`, {
        method: "POST",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Upload failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { message: InboxMessage };
    },
    sendLocation: (token: string, conversationId: string, body: { latitude: number; longitude: number; name?: string; address?: string }) =>
      request<{ message: InboxMessage }>(`/whatsapp/conversations/${conversationId}/send-location`, { method: "POST", body, token }),
    // Pause / resume the AI chatbot for a single chat (human takeover).
    bot: (token: string, conversationId: string, action: "resume" | "pause") =>
      request<{ bot_paused: boolean; bot_paused_until: string | null }>(`/whatsapp/conversations/${conversationId}/bot`, { method: "POST", body: { action }, token }),
    deleteMessage: (token: string, conversationId: string, messageId: string) =>
      request<{ message: string }>(`/whatsapp/conversations/${conversationId}/messages/${messageId}`, { method: "DELETE", token }),
    // Analyse recent chats with AI and add interested customers to the Hot List.
    scanHotLeads: (token: string) =>
      request<{ message: string }>("/whatsapp/hot-list/scan", { method: "POST", token }),
  },

  campaigns: {
    list: (token: string, params?: { search?: string; status?: string; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set("search", params.search);
      if (params?.status) qs.set("status", params.status);
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ campaigns: CampaignItem[]; meta: PaginationMeta }>(
        `/campaigns${q ? `?${q}` : ""}`, { token }
      );
    },
    get: (token: string, id: string) =>
      request<{ campaign: CampaignDetail }>(`/campaigns/${id}`, { token }),
    create: (token: string, body: { name: string; template_id: string; audience_filter?: { tags?: string[]; source?: string }; scheduled_at?: string }) =>
      request<{ campaign: CampaignItem }>("/campaigns", { method: "POST", body, token }),
    start: (token: string, id: string) =>
      request<{ campaign: CampaignItem }>(`/campaigns/${id}/start`, { method: "POST", token }),
    pause: (token: string, id: string) =>
      request<{ campaign: CampaignItem }>(`/campaigns/${id}/pause`, { method: "POST", token }),
    cancel: (token: string, id: string) =>
      request<{ campaign: CampaignItem }>(`/campaigns/${id}/cancel`, { method: "POST", token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/campaigns/${id}`, { method: "DELETE", token }),
  },

  analytics: {
    dashboard: (token: string) =>
      request<DashboardStats>("/analytics/dashboard", { token }),
    messages: (token: string, days?: number) => {
      const qs = days ? `?days=${days}` : "";
      return request<MessageStats>(`/analytics/messages${qs}`, { token });
    },
    campaigns: (token: string) =>
      request<{ campaigns: CampaignStat[] }>("/analytics/campaigns", { token }),
  },

  automations: {
    list: (token: string, params?: { search?: string; status?: string; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set("search", params.search);
      if (params?.status) qs.set("status", params.status);
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ workflows: WorkflowItem[]; meta: PaginationMeta }>(
        `/automations${q ? `?${q}` : ""}`, { token }
      );
    },
    get: (token: string, id: string) =>
      request<{ workflow: WorkflowDetail }>(`/automations/${id}`, { token }),
    create: (token: string, body: { name: string; description?: string; trigger_type: string; trigger_config?: Record<string, unknown> }) =>
      request<{ workflow: WorkflowItem }>("/automations", { method: "POST", body, token }),
    update: (token: string, id: string, body: { name?: string; description?: string; trigger_type?: string; trigger_config?: Record<string, unknown> }) =>
      request<{ workflow: WorkflowItem }>(`/automations/${id}`, { method: "PUT", body, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/automations/${id}`, { method: "DELETE", token }),
    saveCanvas: (token: string, id: string, body: { nodes: WfNodeData[]; edges: WfEdgeData[] }) =>
      request<{ workflow: WorkflowDetail }>(`/automations/${id}/canvas`, { method: "PUT", body, token }),
    activate: (token: string, id: string) =>
      request<{ workflow: WorkflowItem }>(`/automations/${id}/activate`, { method: "POST", token }),
    pause: (token: string, id: string) =>
      request<{ workflow: WorkflowItem }>(`/automations/${id}/pause`, { method: "POST", token }),
    executions: (token: string, id: string, page?: number) => {
      const qs = page ? `?page=${page}` : "";
      return request<{ executions: WfExecution[]; meta: PaginationMeta }>(
        `/automations/${id}/executions${qs}`, { token }
      );
    },
  },

  chatbot: {
    list: (token: string, params?: { search?: string; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set("search", params.search);
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ chatbots: ChatbotItem[]; meta: PaginationMeta }>(
        `/chatbots${q ? `?${q}` : ""}`, { token }
      );
    },
    get: (token: string, id: string) =>
      request<{ chatbot: ChatbotDetail }>(`/chatbots/${id}`, { token }),
    create: (token: string, body: { name: string; phone_number_id?: string | null; welcome_message?: string | null; fallback_message?: string | null; is_active?: boolean }) =>
      request<{ chatbot: ChatbotItem }>("/chatbots", { method: "POST", body, token }),
    update: (token: string, id: string, body: Record<string, unknown>) =>
      request<{ chatbot: ChatbotItem }>(`/chatbots/${id}`, { method: "PUT", body, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/chatbots/${id}`, { method: "DELETE", token }),
    toggle: (token: string, id: string) =>
      request<{ chatbot: ChatbotItem }>(`/chatbots/${id}/toggle`, { method: "POST", token }),
    uploadMedia: async (token: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${BASE}/chatbots/upload-media`, {
        method: "POST", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Upload failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { url: string; path: string };
    },
    addRule: (token: string, id: string, body: { keyword: string; match_type: string; response_text?: string | null; response_type?: string; template_name?: string | null; media_url?: string | null; priority?: number; is_active?: boolean }) =>
      request<{ rule: ChatbotRuleItem }>(`/chatbots/${id}/rules`, { method: "POST", body, token }),
    updateRule: (token: string, botId: string, ruleId: string, body: Record<string, unknown>) =>
      request<{ rule: ChatbotRuleItem }>(`/chatbots/${botId}/rules/${ruleId}`, { method: "PUT", body, token }),
    deleteRule: (token: string, botId: string, ruleId: string) =>
      request<{ message: string }>(`/chatbots/${botId}/rules/${ruleId}`, { method: "DELETE", token }),
    leadFlow: (token: string) =>
      request<LeadFlowStatus>("/chatbots/lead-flow", { token }),
    installLeadFlow: (token: string) =>
      request<{ chatbot: ChatbotDetail; steps: LeadFlowStep[]; message: string }>("/chatbots/lead-flow/install", { method: "POST", token }),
  },

  agents: {
    list: (token: string) =>
      request<{ agents: AgentItem[] }>("/agents", { token }),
    assignable: (token: string) =>
      request<{ agents: { id: string; name: string; is_me: boolean }[] }>("/agents/assignable", { token }),
    get: (token: string, id: string) =>
      request<{ agent: AgentDetail }>(`/agents/${id}`, { token }),
    assign: (token: string, body: { conversation_id: string; agent_id: string }) =>
      request<{ message: string }>("/agents/assign", { method: "POST", body, token }),
    unassign: (token: string, body: { conversation_id: string }) =>
      request<{ message: string }>("/agents/unassign", { method: "POST", body, token }),
    stats: (token: string) =>
      request<{ stats: AgentStat[] }>("/agents/stats", { token }),
  },

  billing: {
    overview: (token: string) =>
      request<{ subscription: SubscriptionItem2 | null; renewal: RenewalInfo | null; wallet: WalletInfo; tenant: { status: string | null; trial_ends_at: string | null } }>(
        "/billing", { token }
      ),
    // Client's own subscription notifications.
    notifications: (token: string) =>
      request<{ notifications: ClientNotification[]; unread: number }>("/subscription-notifications", { token }),
    notificationsUnread: (token: string) =>
      request<{ unread: number }>("/subscription-notifications/unread-count", { token }),
    readNotification: (token: string, id: string) =>
      request<{ message: string }>(`/subscription-notifications/${id}/read`, { method: "POST", token }),
    readAllNotifications: (token: string) =>
      request<{ message: string }>("/subscription-notifications/read-all", { method: "POST", token }),
    plans: (token: string) =>
      request<{ plans: PlanItem[]; gst_rate: number; cycle_discounts?: Record<string, number>; offer?: PricingOffer }>("/billing/plans", { token }),
    wallet: (token: string) =>
      request<{ wallet: WalletInfo; transactions: WalletTxn[] }>("/billing/wallet", { token }),
    invoices: (token: string) =>
      request<{ invoices: InvoiceItem[]; meta: PaginationMeta }>("/billing/invoices", { token }),
    subscribe: (token: string, planId: string) =>
      request<{ subscription: SubscriptionItem2 }>("/billing/subscribe", { method: "POST", body: { plan_id: planId }, token }),
    quote: (token: string, body: { plan_id: string; cycle?: string; coupon?: string }) =>
      request<{
        cycle: string; list_price: number; cycle_price: number; cycle_discount_percent: number;
        coupon: { code: string; discount: number } | null; coupon_error: string | null;
        payable: number; gst_rate: number;
      }>("/billing/quote", { method: "POST", body, token }),
    order: (token: string, planId: string, billing: BillingDetails, cycle = "monthly", coupon?: string) =>
      request<RazorpayOrder>("/billing/order", { method: "POST", body: { plan_id: planId, billing, cycle, coupon }, token }),
    verify: (token: string, body: { plan_id: string; cycle?: string; coupon?: string; billing: BillingDetails; razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
      request<{ message: string; subscription: SubscriptionItem2; invoice: InvoiceItem }>("/billing/verify", { method: "POST", body, token }),
    // Autopay (recurring Razorpay subscription / mandate).
    subscribeAuto: (token: string, planId: string, billing: BillingDetails, cycle = "monthly", coupon?: string) =>
      request<RazorpayOrder & { autopay?: boolean; subscription_id?: string; short_url?: string | null }>(
        "/billing/subscribe-auto", { method: "POST", body: { plan_id: planId, billing, cycle, coupon }, token }),
    verifySubscription: (token: string, body: { plan_id: string; cycle?: string; coupon?: string; billing: BillingDetails; razorpay_subscription_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
      request<{ subscription: SubscriptionItem2; invoice: InvoiceItem }>("/billing/verify-subscription", { method: "POST", body, token }),
  },

  team: {
    list: (token: string) =>
      request<{ members: TeamMember[]; roles: RoleOption[]; features: FeatureOption[] }>("/team", { token }),
    create: (token: string, body: { name: string; email: string; password: string; role: string; features: string[] }) =>
      request<{ member: TeamMember }>("/team", { method: "POST", body, token }),
    update: (token: string, id: string, body: { name?: string; role?: string; features?: string[]; password?: string }) =>
      request<{ member: TeamMember }>(`/team/${id}`, { method: "PUT", body, token }),
    toggle: (token: string, id: string) =>
      request<{ member: TeamMember }>(`/team/${id}/toggle`, { method: "POST", token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/team/${id}`, { method: "DELETE", token }),
  },

  credits: {
    get: (token: string) => request<CreditsInfo>("/credits", { token }),
    packs: (token: string) => request<{ balance: number; packs: CreditPackClient[] }>("/credits/packs", { token }),
    orderPack: (token: string, id: string) =>
      request<{ order_id: string; amount: number; subtotal: number; tax: number; gst_rate: number; currency: string; key_id: string; pack: CreditPackClient }>(`/credits/packs/${id}/order`, { method: "POST", token }),
    confirmPack: (token: string, body: { pack_id: string; razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
      request<{ message: string; balance: number }>("/credits/packs/confirm", { method: "POST", body, token }),
  },

  apiKeys: {
    list: (token: string) => request<{ keys: ApiKeyItem[] }>("/api-keys", { token }),
    create: (token: string, name: string, companyId: string) =>
      request<{ id: number; name: string; company: string; key: string; created_at: string | null }>("/api-keys", { method: "POST", body: { name, company_id: companyId }, token }),
    revoke: (token: string, id: number) =>
      request<{ message: string }>(`/api-keys/${id}`, { method: "DELETE", token }),
  },

  admin: {
    companies: (token: string) =>
      request<{ companies: Company[]; plans: { id: string; name: string }[] }>("/admin/companies", { token }),
    addCredits: (token: string, id: string, amount: number) =>
      request<{ message: string; balance: number }>(`/admin/companies/${id}/credits`, { method: "POST", body: { amount }, token }),
    createCompany: (token: string, body: { company_name: string; owner_name: string; owner_email: string; password: string; phone?: string; plan_id?: string }) =>
      request<{ company: Company }>("/admin/companies", { method: "POST", body, token }),
    toggleCompany: (token: string, id: string) =>
      request<{ message: string; status: string }>(`/admin/companies/${id}/toggle`, { method: "POST", token }),
    assignPlan: (token: string, id: string, planId: string, durationMonths?: number | null) =>
      request<{ message: string }>(`/admin/companies/${id}/plan`, { method: "POST", body: { plan_id: planId, duration_months: durationMonths ?? undefined }, token }),
    // Super-admin custom GBP location limit (overrides the plan). Pass null/"" to
    // clear, "unlimited" or a negative number for unlimited, else an integer.
    setLocationLimit: (token: string, id: string, location_limit: number | "unlimited" | null) =>
      request<{ message: string; location_limit_override: number | null; location_limit_effective: number | null }>(
        `/admin/companies/${id}/location-limit`, { method: "POST", body: { location_limit }, token }),
    // Turn the one-click GBP Lead Automation funnel ON/OFF for a company.
    setLeadFlow: (token: string, id: string, enabled: boolean) =>
      request<{ message: string; lead_flow_enabled: boolean }>(
        `/admin/companies/${id}/lead-flow`, { method: "POST", body: { enabled }, token }),
    // Reset a company's connected GBP locations back to 0 (frees all slots).
    resetLocations: (token: string, id: string) =>
      request<{ message: string; freed: number; location_limit_effective: number | null }>(
        `/admin/companies/${id}/reset-locations`, { method: "POST", token }),
    impersonate: (token: string, id: string) =>
      request<{ token: string; user: User; company: string }>(`/admin/companies/${id}/impersonate`, { method: "POST", token }),
    removeCompany: (token: string, id: string) =>
      request<{ message: string }>(`/admin/companies/${id}`, { method: "DELETE", token }),
    companyUsers: (token: string, id: string) =>
      request<{ users: CompanyUser[] }>(`/admin/companies/${id}/users`, { token }),
    resetUserPassword: (token: string, id: string, userId: string, password: string) =>
      request<{ message: string }>(`/admin/companies/${id}/users/${userId}/reset-password`, { method: "POST", body: { password }, token }),
    updateCompany: (token: string, id: string, body: { company_name?: string; owner_name?: string; owner_email?: string; phone?: string; password?: string }) =>
      request<{ message: string; company: Company }>(`/admin/companies/${id}`, { method: "PUT", body, token }),

    // Subscription management (super admin).
    subscriptionOverview: (token: string) =>
      request<{ overview: SubscriptionOverview }>("/admin/subscriptions/overview", { token }),
    subscriptions: (token: string, query: Record<string, string | number | undefined> = {}) => {
      const qs = Object.entries(query).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
      return request<{ subscriptions: AdminSubscriptionRow[]; meta: PaginationMeta }>(`/admin/subscriptions${qs ? "?" + qs : ""}`, { token });
    },
    subscriptionExportUrl: (filter?: string) =>
      `${BASE}/admin/subscriptions/export${filter ? "?filter=" + encodeURIComponent(filter) : ""}`,
    subscriptionHistory: (token: string, id: string) =>
      request<{ payments: SubscriptionHistoryPayment[]; audit: SubscriptionAuditEntry[] }>(`/admin/subscriptions/${id}/history`, { token }),
    remindSubscription: (token: string, id: string) =>
      request<{ message: string }>(`/admin/subscriptions/${id}/remind`, { method: "POST", token }),
    extendSubscription: (token: string, id: string, days: number) =>
      request<{ message: string }>(`/admin/subscriptions/${id}/extend`, { method: "POST", body: { days }, token }),
    renewSubscription: (token: string, id: string) =>
      request<{ message: string }>(`/admin/subscriptions/${id}/renew`, { method: "POST", token }),
    subscriptionSettings: (token: string) =>
      request<{ settings: SubscriptionNotifSettings }>("/admin/subscriptions/notification-settings", { token }),
    updateSubscriptionSettings: (token: string, body: Partial<SubscriptionNotifSettings>) =>
      request<{ message: string; settings: SubscriptionNotifSettings }>("/admin/subscriptions/notification-settings", { method: "PUT", body, token }),
    // Admin notification bell.
    notifications: (token: string) =>
      request<{ notifications: AdminNotification[]; unread: number }>("/admin/notifications", { token }),
    notificationsUnread: (token: string) =>
      request<{ unread: number }>("/admin/notifications/unread-count", { token }),
    readNotification: (token: string, id: string) =>
      request<{ message: string }>(`/admin/notifications/${id}/read`, { method: "POST", token }),
    readAllNotifications: (token: string) =>
      request<{ message: string }>("/admin/notifications/read-all", { method: "POST", token }),

    // Platform BDM logins (the sales team that works marketing leads).
    bdms: (token: string) =>
      request<{ bdms: BdmUser[] }>("/admin/bdms", { token }),
    createBdm: (token: string, body: { name: string; email: string; password: string; phone?: string }) =>
      request<{ bdm: BdmUser }>("/admin/bdms", { method: "POST", body, token }),
    updateBdm: (token: string, id: string, body: { name?: string; email?: string; phone?: string; status?: string; password?: string }) =>
      request<{ bdm: BdmUser }>(`/admin/bdms/${id}`, { method: "PUT", body, token }),
    removeBdm: (token: string, id: string) =>
      request<{ message: string }>(`/admin/bdms/${id}`, { method: "DELETE", token }),
    payments: (token: string) =>
      request<{ payments: AdminPayment[]; stats: { count: number; paid: number; revenue: string } }>("/admin/payments", { token }),

    billingSettings: (token: string) =>
      request<{ settings: AdminBillingSettings }>("/admin/billing-settings", { token }),
    updateBillingSettings: (token: string, body: Partial<AdminBillingSettings>) =>
      request<{ settings: AdminBillingSettings; message: string }>("/admin/billing-settings", { method: "PUT", body, token }),
    coupons: (token: string) =>
      request<{ coupons: AdminCoupon[] }>("/admin/coupons", { token }),
    createCoupon: (token: string, body: Record<string, unknown>) =>
      request<{ coupon: AdminCoupon }>("/admin/coupons", { method: "POST", body, token }),
    updateCoupon: (token: string, id: string, body: Record<string, unknown>) =>
      request<{ coupon: AdminCoupon }>(`/admin/coupons/${id}`, { method: "PUT", body, token }),
    deleteCoupon: (token: string, id: string) =>
      request<{ message: string }>(`/admin/coupons/${id}`, { method: "DELETE", token }),

    plans: (token: string) =>
      request<{ plans: AdminPlan[]; limit_keys: string[]; feature_keys: string[] }>("/admin/plans", { token }),
    createPlan: (token: string, body: Record<string, unknown>) =>
      request<{ plan: AdminPlan }>("/admin/plans", { method: "POST", body, token }),
    updatePlan: (token: string, id: string, body: Record<string, unknown>) =>
      request<{ plan: AdminPlan }>(`/admin/plans/${id}`, { method: "PUT", body, token }),
    togglePlan: (token: string, id: string) =>
      request<{ plan: AdminPlan }>(`/admin/plans/${id}/toggle`, { method: "POST", token }),
    removePlan: (token: string, id: string) =>
      request<{ message: string }>(`/admin/plans/${id}`, { method: "DELETE", token }),

    settings: (token: string) =>
      request<{ settings: InvoiceSettings }>("/admin/settings", { token }),
    updateSettings: (token: string, body: Partial<InvoiceSettings>) =>
      request<{ settings: InvoiceSettings; message: string }>("/admin/settings", { method: "PUT", body, token }),

    // Public website / footer contact details (email, phone, address, socials).
    siteSettings: (token: string) =>
      request<{ site_settings: SiteSettings }>("/admin/site-settings", { token }),
    updateSiteSettings: (token: string, body: Partial<SiteSettings>) =>
      request<{ site_settings: SiteSettings; message: string }>("/admin/site-settings", { method: "PUT", body, token }),

    // AI provider configuration (select provider + key + model, activate, test)
    aiInsights: (token: string, range: string = "30d") =>
      request<AiInsights>(`/admin/ai-insights?range=${encodeURIComponent(range)}`, { token }),
    clients: (token: string) => request<{ clients: AdminClient[] }>("/admin/clients", { token }),
    createClient: (token: string, body: Partial<AdminClient>) =>
      request<{ client: AdminClient }>("/admin/clients", { method: "POST", body, token }),
    updateClient: (token: string, id: string, body: Partial<AdminClient>) =>
      request<{ client: AdminClient }>(`/admin/clients/${id}`, { method: "PUT", body, token }),
    deleteClient: (token: string, id: string) =>
      request<{ message: string }>(`/admin/clients/${id}`, { method: "DELETE", token }),
    uploadClientLogo: async (token: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${BASE}/admin/clients/upload-logo`, {
        method: "POST", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Upload failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { url: string; path: string };
    },
    work: (token: string) => request<{ items: AdminWorkItem[]; categories: string[] }>("/admin/work", { token }),
    createWork: (token: string, body: Partial<AdminWorkItem>) =>
      request<{ item: AdminWorkItem }>("/admin/work", { method: "POST", body, token }),
    updateWork: (token: string, id: string, body: Partial<AdminWorkItem>) =>
      request<{ item: AdminWorkItem }>(`/admin/work/${id}`, { method: "PUT", body, token }),
    deleteWork: (token: string, id: string) =>
      request<{ message: string }>(`/admin/work/${id}`, { method: "DELETE", token }),
    aiSettings: (token: string) =>
      request<{ ai: AiSettings }>("/admin/ai-settings", { token }),
    updateAiSettings: (token: string, body: AiSettingsUpdate) =>
      request<{ ai: AiSettings; message: string }>("/admin/ai-settings", { method: "PUT", body, token }),
    testAiProvider: (token: string, provider: string) =>
      request<{ result: { ok: boolean; message?: string; sample?: string; model?: string } }>(
        "/admin/ai-settings/test", { method: "POST", body: { provider }, token }),
    testAiImage: (token: string, provider: string) =>
      request<{ result: { ok: boolean; message?: string; model?: string } }>(
        "/admin/ai-settings/test-image", { method: "POST", body: { provider }, token }),

    creditPacks: (token: string) => request<{ packs: AdminCreditPack[] }>("/admin/credit-packs", { token }),
    createCreditPack: (token: string, body: CreditPackInput) =>
      request<{ pack: AdminCreditPack }>("/admin/credit-packs", { method: "POST", body, token }),
    updateCreditPack: (token: string, id: string, body: CreditPackInput) =>
      request<{ pack: AdminCreditPack }>(`/admin/credit-packs/${id}`, { method: "PUT", body, token }),
    toggleCreditPack: (token: string, id: string) =>
      request<{ pack: AdminCreditPack }>(`/admin/credit-packs/${id}/toggle`, { method: "POST", token }),
    removeCreditPack: (token: string, id: string) =>
      request<{ message: string }>(`/admin/credit-packs/${id}`, { method: "DELETE", token }),
  },

  assistant: {
    ask: (token: string, question: string, language?: string) =>
      request<{ answer: string; snapshot: Record<string, number | string> }>(
        "/assistant/ask", { method: "POST", body: { question, language }, token }
      ),
    // Open-ended marketing advisor chat (AI Chat Mode).
    chat: (token: string, message: string, language?: string) =>
      request<{ answer: string; source: string; credits: number | null }>(
        "/assistant/chat", { method: "POST", body: { message, language }, token }
      ),
  },

  // ---- AI Media generation (text-to-image, optional reference image) ----
  aiMedia: {
    // Per-location AI Studio library: scope list + generate to the active location.
    list: (token: string, location?: string) =>
      request<{ media: AiMediaItem[] }>(`/ai-media${location ? `?location=${location}` : ""}`, { token }),
    generate: async (token: string, prompt: string, image?: File | null, location?: string) => {
      const qs = location ? `?location=${location}` : "";
      if (!image) {
        return request<{ media: AiMediaItem; source: string; reason?: string | null; credits: number | null }>(
          `/ai-media${qs}`, { method: "POST", body: { prompt }, token }
        );
      }
      const form = new FormData();
      form.append("prompt", prompt);
      form.append("image", image);
      const res = await fetch(`${BASE}/ai-media${qs}`, { method: "POST", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, body: form });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Generation failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { media: AiMediaItem; source: string; reason?: string | null; credits: number | null };
    },
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/ai-media/${id}`, { method: "DELETE", token }),
    // Suggest a business-tailored caption + image prompt for a chosen theme.
    suggest: (token: string, theme?: string, location?: string) =>
      request<{ caption: string; image_prompt: string }>(
        `/ai-media/suggest${location ? `?location=${location}` : ""}`, { method: "POST", body: { theme }, token }),
  },

  support: {
    list: (token: string, params?: { status?: string; search?: string; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set("status", params.status);
      if (params?.search) qs.set("search", params.search);
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ tickets: SupportTicket[]; meta: { current_page: number; last_page: number; total: number } }>(
        `/support${q ? `?${q}` : ""}`, { token }
      );
    },
    create: (token: string, body: { subject: string; description: string; priority?: string; category?: string }) =>
      request<{ ticket: SupportTicket }>("/support", { method: "POST", body, token }),
    get: (token: string, id: string) =>
      request<{ ticket: SupportTicket }>(`/support/${id}`, { token }),
    adminList: (token: string, params?: { status?: string; search?: string; page?: number }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set("status", params.status);
      if (params?.search) qs.set("search", params.search);
      if (params?.page) qs.set("page", String(params.page));
      const q = qs.toString();
      return request<{ tickets: (SupportTicket & { tenant_name: string })[]; meta: { current_page: number; last_page: number; total: number } }>(
        `/support/admin/all${q ? `?${q}` : ""}`, { token }
      );
    },
    reply: (token: string, id: string, body: { admin_reply: string; status?: string }) =>
      request<{ ticket: SupportTicket }>(`/support/${id}/reply`, { method: "PUT", body, token }),
  },

  social: {
    connection: (token: string) =>
      request<{ connection: SocialConnection | null; facebook_app_id: string | null; api_version: string }>("/social/connection", { token }),
    pages: (token: string, userToken: string) =>
      request<{ pages: { id: string; name: string; access_token: string; ig_user_id: string | null; ig_username: string | null }[] }>(
        "/social/pages", { method: "POST", body: { user_token: userToken }, token }
      ),
    connect: (token: string, body: { page_id: string; page_access_token: string }) =>
      request<{ connection: SocialConnection }>("/social/connect", { method: "POST", body, token }),
    recheckInstagram: (token: string) =>
      request<{ connection: SocialConnection; message: string }>("/social/recheck-instagram", { method: "POST", token }),
    disconnect: (token: string) =>
      request<{ message: string }>("/social/connection", { method: "DELETE", token }),
    posts: (token: string) =>
      request<{ posts: SocialPost[] }>("/social/posts", { token }),
    publishPost: (token: string, id: string) =>
      request<{ post: SocialPost }>(`/social/posts/${id}/publish`, { method: "POST", token }),
    updatePost: (token: string, id: string, body: { caption: string | null }) =>
      request<{ post: SocialPost; note?: string | null }>(`/social/posts/${id}`, { method: "PUT", body, token }),
    deletePost: (token: string, id: string) =>
      request<{ message: string; note?: string | null }>(`/social/posts/${id}`, { method: "DELETE", token }),
    createPost: async (
      token: string,
      body: { caption?: string; image_url?: string; targets: string[]; scheduled_at?: string; image?: File | null }
    ) => {
      const form = new FormData();
      if (body.caption) form.append("caption", body.caption);
      if (body.image_url) form.append("image_url", body.image_url);
      if (body.scheduled_at) form.append("scheduled_at", body.scheduled_at);
      body.targets.forEach((t) => form.append("targets[]", t));
      if (body.image) form.append("image", body.image);
      const res = await fetch(`${BASE}/social/posts`, {
        method: "POST",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Post failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { post: SocialPost };
    },
  },

  // ---- Lead Management dashboard ----
  leads: {
    list: (token: string, params?: { source?: string; stage?: string; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.source) qs.set("source", params.source);
      if (params?.stage) qs.set("stage", params.stage);
      if (params?.search) qs.set("search", params.search);
      const q = qs.toString();
      return request<LeadsResponse>(`/leads${q ? `?${q}` : ""}`, { token });
    },
    create: (token: string, body: Partial<LeadItem> & { name: string; source: string }) =>
      request<{ lead: LeadItem }>("/leads", { method: "POST", body, token }),
    update: (token: string, id: string, body: Partial<LeadItem>) =>
      request<{ lead: LeadItem }>(`/leads/${id}`, { method: "PUT", body, token }),
    move: (token: string, id: string, stage: string) =>
      request<{ lead: LeadItem }>(`/leads/${id}/move`, { method: "PUT", body: { stage }, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/leads/${id}`, { method: "DELETE", token }),
    sync: (token: string, source: string) =>
      request<{ synced: number; message: string }>("/leads/sync", { method: "POST", body: { source }, token }),
    // Meta Lead Ads connection
    metaConnection: (token: string) => request<LeadConnection>("/leads/meta/connection", { token }),
    metaConnect: (token: string) => request<{ url: string }>("/leads/meta/connect", { token }),
    metaDisconnect: (token: string) => request<{ message: string }>("/leads/meta/connection", { method: "DELETE", token }),
    // Google Lead Form webhook details
    googleConnection: (token: string) => request<GoogleLeadConnection>("/leads/google/connection", { token }),
    googleDisconnect: (token: string) => request<{ message: string }>("/leads/google/connection", { method: "DELETE", token }),
  },

  // ---- Platform BDM lead desk (marketing signups: Home / GBP / WhatsApp) ----
  bdm: {
    leads: (token: string, params?: { source?: string; status?: string; search?: string }) => {
      const q = new URLSearchParams();
      if (params?.source) q.set("source", params.source);
      if (params?.status) q.set("status", params.status);
      if (params?.search) q.set("search", params.search);
      const qs = q.toString();
      return request<BdmLeadsResponse>(`/bdm/leads${qs ? `?${qs}` : ""}`, { token });
    },
    updateLead: (token: string, id: string, body: { status?: string; notes?: string | null; name?: string; email?: string; follow_up_at?: string | null }) =>
      request<{ lead: BdmLead }>(`/bdm/leads/${id}`, { method: "PUT", body, token }),
    markContacted: (token: string, id: string) =>
      request<{ lead: BdmLead }>(`/bdm/leads/${id}/contacted`, { method: "POST", token }),
  },

  // ---- Google Business Profile / Reviews dashboard ----
  gbp: {
    overview: (token: string, location?: string) =>
      request<GbpOverview>(`/gbp/overview${location ? `?location=${encodeURIComponent(location)}` : ""}`, { token }),
    reviews: (token: string, params?: { location?: string; unreplied?: boolean; rating?: number }) => {
      const qs = new URLSearchParams();
      if (params?.location) qs.set("location", params.location);
      if (params?.unreplied) qs.set("unreplied", "1");
      if (params?.rating) qs.set("rating", String(params.rating));
      const q = qs.toString();
      return request<{ reviews: GbpReviewItem[] }>(`/gbp/reviews${q ? `?${q}` : ""}`, { token });
    },
    privateFeedback: (token: string, location?: string) =>
      request<{ feedback: GbpPrivateFeedbackItem[] }>(
        `/gbp/private-feedback${location ? `?location=${location}` : ""}`, { token }
      ),
    reply: (token: string, id: string, reply: string) =>
      request<{ review: GbpReviewItem }>(`/gbp/reviews/${id}/reply`, { method: "POST", body: { reply }, token }),
    suggestReply: (token: string, id: string) =>
      request<{ review: GbpReviewItem; draft: string; source: string; credits: number | null }>(
        `/gbp/reviews/${id}/suggest`, { method: "POST", token }
      ),
    optimize: (token: string) => request<GbpOptimizeResult>("/gbp/optimize", { method: "POST", token }),
    sync: (token: string) => request<{ synced: number; message: string }>("/gbp/sync", { method: "POST", token }),

    // Business Information editor (About / Contact / Location / Hours / More)
    profile: (token: string, location?: string) =>
      request<{ profile: GbpProfile; connected: boolean; attribute_groups: string[] }>(
        `/gbp/profile${location ? `?location=${location}` : ""}`, { token }),
    updateProfile: (token: string, body: Partial<GbpProfile>, location?: string) =>
      request<{ profile: GbpProfile; synced_to_google: boolean; message: string }>(
        `/gbp/profile${location ? `?location=${location}` : ""}`, { method: "PUT", body, token }),
    // AI: rewrite the business description for local SEO.
    aiRewriteProfile: (token: string, body: { keywords?: string[]; location?: string }) =>
      request<{ description: string; source: string; credits: number | null }>(
        "/gbp/profile/ai-rewrite", { method: "POST", body, token }),
    // AI: analyse the business and set up the WHOLE profile automatically.
    autoSetupProfile: (token: string, location?: string) =>
      request<{ profile: GbpProfile; changed: string[]; synced_to_google: boolean; credits: number | null; message: string }>(
        `/gbp/profile/auto-setup${location ? `?location=${location}` : ""}`, { method: "POST", token }),
    // AI: generate a batch of posts and schedule them.
    autoPlanPosts: (token: string, body: { count?: number; cadence_days?: number; start_at?: string; with_images?: boolean; keywords?: string[]; location?: string; theme?: string }) =>
      request<{ posts: GbpPostItem[]; created: number; with_images: boolean; credits: number | null; message: string }>(
        "/gbp/posts/auto-plan", { method: "POST", body, token }),

    // Plan-slot connect / disconnect. Connect enforces the plan location limit +
    // permanent-slot ownership server-side; disconnect reserves the slot for the
    // SAME location (it can never be reassigned to a different location).
    connectLocation: (token: string, id: string) =>
      request<{ message: string; slot_no?: number }>(`/gbp/locations/${id}/connect`, { method: "POST", token }),
    disconnectLocation: (token: string, id: string) =>
      request<{ message: string }>(`/gbp/locations/${id}/disconnect`, { method: "POST", token }),

    // Hide / restore a synced location (keep only the ones you manage).
    setLocationHidden: (token: string, id: string, hidden: boolean) =>
      request<{ message: string }>(`/gbp/locations/${id}/hidden`, { method: "POST", body: { hidden }, token }),
    keepOnlyLocation: (token: string, id: string) =>
      request<{ message: string }>(`/gbp/locations/${id}/only`, { method: "POST", token }),
    removeLocation: (token: string, id: string) =>
      request<{ message: string }>(`/gbp/locations/${id}`, { method: "DELETE", token }),

    // Buy extra location slots (one-time Razorpay). info → current price + usage;
    // orderAddon → create a Razorpay order for N locations; confirmAddon → verify
    // the payment and raise the tenant's location limit.
    addonInfo: (token: string) =>
      request<LocationAddonInfo>("/locations/addon", { token }),
    orderAddon: (token: string, quantity: number) =>
      request<{ order_id: string; amount: number; subtotal: number; tax: number; gst_rate: number; currency: string; key_id: string; quantity: number; price: number }>(
        "/locations/addon/order", { method: "POST", body: { quantity }, token }),
    confirmAddon: (token: string, body: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
      request<{ message: string; limit: number | null; added: number }>(
        "/locations/addon/confirm", { method: "POST", body, token }),

    // Automation control centre (ON/OFF toggles + cadence + QR review-assist).
    // All three are scoped to the ACTIVE location (its own settings + Brand Kit).
    automation: (token: string, location?: string) =>
      request<GbpAutomationResponse>(`/gbp/automation${location ? `?location=${location}` : ""}`, { token }),
    updateAutomation: (token: string, body: Partial<GbpAutomationSettings> & { brand?: GbpBrand }, location?: string) =>
      request<GbpAutomationResponse & { message: string }>(`/gbp/automation${location ? `?location=${location}` : ""}`, { method: "PUT", body, token }),
    // Run the enabled automations immediately (don't wait for the scheduler).
    runAutomationsNow: (token: string, location?: string) =>
      request<GbpAutomationResponse & { message: string; ran: { replies: number; posts: number; images: number } }>(
        `/gbp/automation/run${location ? `?location=${location}` : ""}`, { method: "POST", token }),

    // Business insights + Google audit / health score.
    // Pass a custom range with { start, end } (YYYY-MM-DD) to see any period,
    // down to a single day; otherwise `days` is the rolling window.
    insights: (token: string, days = 30, location?: string, range?: { start: string; end: string }) => {
      const qs = new URLSearchParams({ days: String(days) });
      if (location) qs.set("location", location);
      if (range?.start && range?.end) { qs.set("start", range.start); qs.set("end", range.end); }
      return request<GbpInsights>(`/gbp/insights?${qs.toString()}`, { token });
    },
    health: (token: string) => request<GbpHealth>("/gbp/health", { token }),

    // GBP posts (localPosts)
    posts: (token: string, location?: string) =>
      request<{ posts: GbpPostItem[]; counts: { total: number; published: number; scheduled: number; draft: number } }>(`/gbp/posts${location ? `?location=${location}` : ""}`, { token }),
    uploadImage: async (token: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${BASE}/gbp/upload`, { method: "POST", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, body: form });
      const json = await res.json().catch(() => null);
      if (!res.ok || (json && json.success === false)) {
        const err: ApiError = { message: json?.message ?? `Upload failed (${res.status})`, errors: json?.errors, status: res.status };
        throw err;
      }
      return json.data as { url: string; path: string };
    },
    generatePost: (token: string, body: { topic: string; type?: string; location?: string; image_url?: string | null }) =>
      request<{ text: string; source: string; credits: number | null }>("/gbp/posts/generate", { method: "POST", body, token }),
    site: (token: string, location?: string) =>
      request<{ site: BusinessSiteInfo | null }>(`/gbp/site${location ? `?location=${encodeURIComponent(location)}` : ""}`, { token }),
    generateSite: (token: string, location?: string) =>
      request<{ site: BusinessSiteInfo; message: string }>(`/gbp/site/generate${location ? `?location=${encodeURIComponent(location)}` : ""}`, { method: "POST", token }),
    createPost: (token: string, body: GbpPostInput) => request<{ post: GbpPostItem }>("/gbp/posts", { method: "POST", body, token }),
    updatePost: (token: string, id: string, body: Partial<GbpPostInput>) => request<{ post: GbpPostItem }>(`/gbp/posts/${id}`, { method: "PUT", body, token }),
    publishPost: (token: string, id: string) => request<{ post: GbpPostItem }>(`/gbp/posts/${id}/publish`, { method: "POST", token }),
    deletePost: (token: string, id: string) => request<{ message: string }>(`/gbp/posts/${id}`, { method: "DELETE", token }),

    // GBP photos (media)
    photos: (token: string, location?: string) =>
      request<{ photos: GbpPhotoItem[] }>(`/gbp/photos${location ? `?location=${location}` : ""}`, { token }),
    captionPhoto: (token: string, body: { topic: string; location?: string }) =>
      request<{ text: string; source: string; credits: number | null }>("/gbp/photos/caption", { method: "POST", body, token }),
    createPhoto: (token: string, body: GbpPhotoInput) => request<{ photo: GbpPhotoItem }>("/gbp/photos", { method: "POST", body, token }),
    publishPhoto: (token: string, id: string) => request<{ photo: GbpPhotoItem }>(`/gbp/photos/${id}/publish`, { method: "POST", token }),
    deletePhoto: (token: string, id: string) => request<{ message: string }>(`/gbp/photos/${id}`, { method: "DELETE", token }),

    // GBP OAuth connection
    connection: (token: string) => request<GbpConnection>("/gbp/connection", { token }),
    connect: (token: string) => request<{ url: string }>("/gbp/connect", { token }),
    disconnect: (token: string) => request<{ message: string }>("/gbp/connection", { method: "DELETE", token }),
  },

  // ---- SEO toolkit (keyword tracking, rank checker, competitor analysis) ----
  seo: {
    // overview / keywords / competitors are scoped to the ACTIVE GBP location.
    overview: (token: string, location?: string) =>
      request<SeoOverview>(`/seo/overview${location ? `?location=${location}` : ""}`, { token }),
    keywords: (token: string, location?: string) =>
      request<{ keywords: SeoKeywordItem[] }>(`/seo/keywords${location ? `?location=${location}` : ""}`, { token }),
    addKeyword: (token: string, body: { keyword: string; city?: string; location_id?: string }) =>
      request<{ keyword: SeoKeywordItem }>("/seo/keywords", { method: "POST", body, token }),
    checkKeyword: (token: string, id: string) =>
      request<{ keyword: SeoKeywordItem; result: SeoRankResult }>(`/seo/keywords/${id}/check`, { method: "POST", token }),
    keywordHistory: (token: string, id: string) =>
      request<{ snapshots: SeoSnapshot[] }>(`/seo/keywords/${id}/history`, { token }),
    deleteKeyword: (token: string, id: string) =>
      request<{ message: string }>(`/seo/keywords/${id}`, { method: "DELETE", token }),
    generate: (token: string, body: { business: string; city: string; industry?: string }) =>
      request<{ groups: { theme: string; keywords: string[] }[]; source: string }>("/seo/keywords/generate", { method: "POST", body, token }),
    competitors: (token: string, location?: string) =>
      request<{ competitors: SeoCompetitorItem[] }>(`/seo/competitors${location ? `?location=${location}` : ""}`, { token }),
    addCompetitor: (token: string, body: { name: string; city?: string; location_id?: string }) =>
      request<{ competitor: SeoCompetitorItem }>("/seo/competitors", { method: "POST", body, token }),
    analyzeCompetitor: (token: string, id: string) =>
      request<{ competitor: SeoCompetitorItem; result: SeoCompetitorResult }>(`/seo/competitors/${id}/analyze`, { method: "POST", token }),
    deleteCompetitor: (token: string, id: string) =>
      request<{ message: string }>(`/seo/competitors/${id}`, { method: "DELETE", token }),
  },

  // ---- Ads reporting ----
  ads: {
    list: (token: string, network?: string) => {
      const q = network ? `?network=${network}` : "";
      return request<AdsResponse>(`/ads${q}`, { token });
    },
    create: (token: string, body: Partial<AdReportItem> & { network: string; campaign: string; period_start: string; period_end: string }) =>
      request<{ report: AdReportItem }>("/ads", { method: "POST", body, token }),
    remove: (token: string, id: string) =>
      request<{ message: string }>(`/ads/${id}`, { method: "DELETE", token }),
  },

  // ---- Customer invoicing ----
  invoicing: {
    invoices: (token: string, q?: string) =>
      request<{ invoices: InvoicingListItem[]; stats: InvoicingStats }>(`/invoicing/invoices${q ? `?q=${encodeURIComponent(q)}` : ""}`, { token }),
    getInvoice: (token: string, id: string) =>
      request<{ invoice: InvoicingInvoice; profile: InvoiceProfileData }>(`/invoicing/invoices/${id}`, { token }),
    createInvoice: (token: string, body: { customer_id: string; issue_date: string; due_date?: string; notes?: string; items: InvoicingItemInput[] }) =>
      request<{ invoice: InvoicingInvoice }>("/invoicing/invoices", { method: "POST", body, token }),
    markSent: (token: string, id: string) =>
      request<{ message: string }>(`/invoicing/invoices/${id}/sent`, { method: "POST", token }),
    markPaid: (token: string, id: string) =>
      request<{ message: string }>(`/invoicing/invoices/${id}/paid`, { method: "POST", token }),
    removeInvoice: (token: string, id: string) =>
      request<{ message: string }>(`/invoicing/invoices/${id}`, { method: "DELETE", token }),
    customers: (token: string) => request<{ customers: InvoicingCustomer[] }>("/invoicing/customers", { token }),
    addCustomer: (token: string, body: { name: string; phone?: string; email?: string; gstin?: string; billing_address?: string }) =>
      request<{ customer: { id: string; name: string } }>("/invoicing/customers", { method: "POST", body, token }),
    removeCustomer: (token: string, id: string) =>
      request<{ message: string }>(`/invoicing/customers/${id}`, { method: "DELETE", token }),
    services: (token: string) => request<{ services: InvoicingService[] }>("/invoicing/services", { token }),
    addService: (token: string, body: { name: string; price: number; gst_percent?: number; category_id?: string }) =>
      request<{ service: { id: string; name: string } }>("/invoicing/services", { method: "POST", body, token }),
    removeService: (token: string, id: string) =>
      request<{ message: string }>(`/invoicing/services/${id}`, { method: "DELETE", token }),
    expenses: (token: string, month?: string) => {
      const q = month ? `?month=${month}` : "";
      return request<{ expenses: InvoicingExpense[]; stats: { spent_this_month: number; count: number } }>(`/invoicing/expenses${q}`, { token });
    },
    addExpense: (token: string, body: { date: string; description: string; category?: string; method: string; amount: number }) =>
      request<{ expense: { id: string } }>("/invoicing/expenses", { method: "POST", body, token }),
    removeExpense: (token: string, id: string) =>
      request<{ message: string }>(`/invoicing/expenses/${id}`, { method: "DELETE", token }),
    profile: (token: string) => request<{ profile: InvoiceProfileData }>("/invoicing/profile", { token }),
    updateProfile: (token: string, body: Partial<InvoiceProfileData>) =>
      request<{ profile: InvoiceProfileData }>("/invoicing/profile", { method: "PUT", body, token }),
  },
};

// ---- Integration connection types ----
export type GbpConnection = {
  configured: boolean;
  connected: boolean;
  status: string | null;
  account: string | null;
  last_synced_at: string | null;
};

export type LeadConnection = {
  configured: boolean;
  connected: boolean;
  status: string | null;
  page: string | null;
  last_synced_at: string | null;
};

export type GoogleLeadConnection = {
  connected: boolean;
  webhook_url: string;
  google_key: string;
  last_synced_at: string | null;
};

// ---- SEO types ----
export type SeoOverview = {
  keywords: number;
  competitors: number;
  checks_this_month: number;
  ai_configured: boolean;
  locations: { id: string; name: string }[];
  context?: { business: string; city: string | null; industry: string | null; location_id: string } | null;
};
export type SeoKeywordItem = {
  id: string;
  keyword: string;
  city: string | null;
  location: { id: string; name: string } | null;
  latest_rank: string | null;
  checks: number;
  last_checked_at: string | null;
  created_at: string | null;
};
export type SeoRankResult = {
  source: string;
  rank: string | null;
  summary: string;
  tips: string[];
};
export type SeoSnapshot = { rank: string | null; source: string; checked_at: string | null; summary: string | null };
export type SeoCompetitorItem = {
  id: string;
  name: string;
  city: string | null;
  location: { id: string; name: string } | null;
  analysis: string | null;
  last_analyzed_at: string | null;
};
export type SeoCompetitorResult = {
  source: string;
  summary: string;
  strengths: string[];
  gaps: string[];
  actions: string[];
  my_stats?: { avg: number; total: number; name: string };
};

// ---- Ads types ----
export type AdReportItem = {
  id: string;
  network: string;
  campaign: string;
  spend: number;
  clicks: number;
  impressions: number;
  conversions: number;
  leads: number;
  ctr: number;
  cpl: number | null;
  location: { id: string; name: string } | null;
  period_start: string | null;
  period_end: string | null;
};
export type AdsResponse = {
  reports: AdReportItem[];
  networks: string[];
  totals: { spend: number; clicks: number; impressions: number; conversions: number; leads: number };
  has_google: boolean;
  has_meta: boolean;
};

// ---- Invoicing types ----
export type InvoicingStats = { outstanding: number; paid_this_month: number; drafts: number };
export type InvoicingListItem = {
  id: string;
  invoice_number: string;
  customer_name: string | null;
  issue_date: string | null;
  due_date: string | null;
  status: string;
  total: number;
};
export type InvoicingItemInput = { description: string; service_id?: string; quantity: number; unit_price: number; gst_percent?: number };
export type InvoicingInvoiceItem = {
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  gst_percent: number;
  amount: number;
};
export type InvoicingInvoice = {
  id: string;
  invoice_number: string;
  customer: { id: string; name: string } | null;
  issue_date: string | null;
  due_date: string | null;
  status: string;
  subtotal: number;
  gst_total: number;
  total: number;
  notes: string | null;
  paid_at: string | null;
  items: InvoicingInvoiceItem[];
};
export type InvoicingCustomer = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  gstin: string | null;
  billing_address: string | null;
  invoices_count: number;
};
export type InvoicingService = {
  id: string;
  name: string;
  price: number;
  gst_percent: number;
  status: string;
  category: string | null;
  category_id: string | null;
};
export type InvoicingExpense = {
  id: string;
  date: string | null;
  description: string;
  category: string | null;
  method: string;
  amount: number;
};
export type InvoiceProfileData = {
  company_name: string | null;
  business_type: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  state: string | null;
  bank_name: string | null;
  bank_account: string | null;
  ifsc: string | null;
  invoice_prefix: string;
  next_invoice_number: number;
  default_gst: number | string;
  currency: string;
  round_total: boolean;
};

// ---- Lead Management types ----
export type LeadItem = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  source: string;
  stage: string;
  score: number;
  value: number | null;
  notes: string | null;
  agent: { id: string; name: string } | null;
  last_contacted_at: string | null;
  created_at: string | null;
};

export type LeadsResponse = {
  leads: LeadItem[];
  stages: string[];
  sources: string[];
  stats: {
    total: number;
    by_stage: Record<string, number>;
    by_source: Record<string, number>;
    converted: number;
    pipeline_value: number;
  };
};

// ---- GBP types ----
export type GbpLocationItem = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  category: string | null;
  rating: number;
  review_count: number;
  is_verified: boolean;
  is_hidden?: boolean;
  last_synced_at: string | null;
  total_reviews?: number;
  avg_rating?: number;
};

export type GbpReviewItem = {
  id: string;
  location: { id: string; name: string } | null;
  author_name: string | null;
  author_photo: string | null;
  rating: number;
  comment: string | null;
  reply: string | null;
  draft_reply: string | null;
  sentiment: "positive" | "negative" | "neutral" | null;
  replied_at: string | null;
  reviewed_at: string | null;
};

export type GbpPrivateFeedbackItem = {
  id: string;
  rating: number;
  comment: string | null;
  author_name: string | null;
  location: string | null;
  created_at: string | null;
};

export type GbpOptimizeResult = {
  source: "ai" | "branded" | "fallback";
  summary: string;
  actions: GbpHealthAction[];
  health: GbpHealth;
  credits: number | null;
};

export type AiMediaItem = {
  id: string;
  type: string;
  prompt: string;
  image_data: string | null;
  model: string | null;
  source: "ai" | "branded" | "fallback";
  created_at: string | null;
};

export type GbpSlotFlags = { connected?: boolean; reserved?: boolean; slot_no?: number | null; can_connect?: boolean; locked?: boolean };

export type GbpOverview = {
  max_locations?: number | null;
  location_limit?: number | null;
  slots_used?: number;
  slots_connected?: number;
  slots_available?: number | null;
  active_location?: { id: string; name: string } | null;
  locations: (GbpLocationItem & { total_reviews?: number; avg_rating?: number } & GbpSlotFlags)[];
  hidden_locations?: ({ id: string; name: string; review_count: number } & GbpSlotFlags)[];
  stats: {
    locations: number;
    total_reviews: number;
    average_rating: number;
    unreplied: number;
    replied?: number;
    rating_distribution: Record<string, number>;
  };
  health?: GbpHealth;
  summary?: {
    reviews: number;
    avg_rating: number;
    posts: number;
    photos: number;
    social: number;
    leads: number;
    leads_converted: number;
    ad_spend: number;
    credit_balance: number;
    plan: string;
    last_synced_at: string | null;
  };
  charts?: {
    star_dist: Record<string, number>;
    directory: { Google: number; Facebook: number; Others: number };
    replied: number;
    unreplied: number;
    trend_labels: string[];
    trend_avg: (number | null)[];
    trend_count: (number | null)[];
    trend_resp: (number | null)[];
    breakdown: Record<string, number[]>;
    avg_response: number;
  };
  recent_reviews?: GbpReviewItem[];
};

export type GbpPostItem = {
  id: string;
  location: { id: string; name: string } | null;
  type: string;
  summary: string;
  image_url: string | null;
  cta_type: string | null;
  cta_url: string | null;
  status: "DRAFT" | "PUBLISHED" | "SCHEDULED" | "FAILED";
  published_at: string | null;
  scheduled_at: string | null;
  created_at: string | null;
  title: string | null;
  coupon_code: string | null;
  terms: string | null;
  event_start: string | null;
  event_end: string | null;
  fail_reason?: string | null;
};
export type GbpPostInput = {
  location: string; summary: string; type?: string;
  image_url?: string | null; cta_type?: string | null; cta_url?: string | null;
  schedule_at?: string | null; title?: string | null; coupon_code?: string | null;
  terms?: string | null; event_start?: string | null; event_end?: string | null;
};

export type GbpPhotoItem = {
  id: string;
  location: { id: string; name: string } | null;
  image_url: string;
  caption: string | null;
  category: string;
  status: "DRAFT" | "PUBLISHED" | "SCHEDULED" | "FAILED";
  published_at: string | null;
  scheduled_at: string | null;
  created_at: string | null;
};
export type GbpPhotoInput = { location: string; image_url: string; caption?: string | null; category?: string; schedule_at?: string | null };

export type GbpInsights = {
  connected: boolean;
  days?: number;
  range?: { start: string; end: string } | null;
  location?: { id: string; name: string };
  metrics: Record<string, number>;
  series: { date: string; value: number }[];
  labels: Record<string, string>;
  message?: string;
};

export type BusinessSiteInfo = {
  id: string;
  slug: string;
  title: string;
  status: string;
  url: string;
  published_at: string | null;
};

export type GbpHealthAction = {
  priority: string;
  title?: string;
  why?: string;
  icon?: string;
  cta?: string;
  module?: string;
  text?: string;
};
export type GbpHealth = {
  score: number;
  grade: string;
  sub_scores: { key: string; label: string; score: number; detail: string; icon?: string; color?: string }[];
  actions: GbpHealthAction[];
};

export type CreditLedgerRow = { id: string; delta: number; balance_after: number; action: string; description: string | null; at: string | null };
export type CreditsInfo = {
  balance: number | null;
  allowance: number | null;
  reset_at: string | null;
  costs: Record<string, number>;
  ledger: CreditLedgerRow[];
};

export type SocialConnection = {
  id: string;
  page_id: string;
  page_name: string | null;
  ig_user_id: string | null;
  ig_username: string | null;
  instagram_linked: boolean;
  status: string;
  connected_at: string | null;
};

export type SocialPost = {
  id: string;
  caption: string | null;
  image_url: string | null;
  media_type?: string; // "image" | "video"
  targets: string[];
  status: string;
  results: Record<string, { status: string; id?: string; error?: string }> | null;
  scheduled_at: string | null;
  published_at: string | null;
  created_at: string | null;
};

export type TeamMember = {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  status: string;
  role: string;            // "admin" | "agent"
  role_label: string;      // "Admin" | "Agent"
  features: string[];      // feature keys an agent can access
  last_login_at: string | null;
  created_at: string | null;
};

export type RoleOption = { value: string; label: string };
export type FeatureOption = { key: string; label: string };

export type Company = {
  id: string;
  name: string;
  status: string;
  users_count: number;
  owner_name: string | null;
  owner_email: string | null;
  plan_id?: string | null;
  plan_name?: string | null;
  plan_months?: number | null; // current plan duration in months (null = no plan)
  agents_used?: number;
  agents_limit?: number | null; // null = unlimited
  location_limit_override?: number | null; // null = none set, -1 = unlimited, else int
  location_limit_effective?: number | null; // null = unlimited (override or plan)
  lead_flow_enabled?: boolean; // GBP Lead Automation funnel available to this company
  trial_ends_at: string | null;
  created_at: string | null;
};

export type CompanyUser = {
  id: string;
  name: string;
  email: string;
  status: string;
  role: string;
};

export type AdminPayment = {
  id: string;
  number: string;
  company: string;
  customer: string | null;
  customer_email?: string | null;
  months?: number | null; // plan duration purchased (null = unknown)
  plan: string | null;
  status: string;
  gateway: string;
  payment_id: string | null;
  total: string;
  issued_at: string | null;
};

export type AdminBillingSettings = {
  cycle_discounts: Record<string, number>;
  enabled_cycles: string[];
  offer_label: string | null;
  offer_ends_at: string | null;
  offer_active: boolean;
  location_price: number;
  location_gst_rate: number;
  available_cycles: { key: string; label: string; months: number }[];
};

export type LocationAddonInfo = {
  configured: boolean;
  price: number;          // charged per location now (monthly × months left)
  monthly_price?: number; // admin-set per-location monthly rate
  months?: number;        // whole months left on the plan (what `price` covers)
  gst_rate: number;
  currency: string;
  limit: number | null;   // null = unlimited
  used: number;
  connected: number;
};

export type AdminCoupon = {
  id: string;
  code: string;
  type: "percent" | "flat";
  value: number;
  max_discount: number | null;
  min_amount: number | null;
  max_uses: number | null;
  used_count: number;
  cycles: string[] | null;
  starts_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  live: boolean;
};

export type AdminPlan = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  billing_period: string;
  price: number;
  base?: number;
  gst?: number;
  gst_rate?: number;
  gst_rate_own?: number | null;
  credits?: number;
  modules?: number;
  currency: string;
  limits: Record<string, number>;
  features: Record<string, boolean>;
  is_active: boolean;
  is_public: boolean;
  sort_order: number;
  subscribers: number;
};

export type AdminCreditPack = {
  id: string;
  name: string;
  credits: number;
  price: number;
  gst_rate: number;
  base: number;
  gst: number;
  sort_order: number;
  is_active: boolean;
};
export type CreditPackInput = { name: string; credits: number; price: number; gst_rate?: number; sort_order?: number; is_active?: boolean };
export type CreditPackClient = { id: string; name: string; credits: number; price: number; gst_rate: number; base: number; gst: number };

export type WaNumber = {
  id: string;
  phone_number_id: string;
  display_phone_number: string;
  verified_name: string | null;
  quality_rating: string | null;
  status: string;
  is_default: boolean;
  is_registered: boolean;
  coexistence?: boolean;
  waba?: { id: string; name: string; waba_id: string; status: string };
  created_at: string | null;
};

export type WaConfig = {
  app_id: string | null;
  config_id: string | null;
  api_version: string;
  es_feature_type?: string;
  embedded_signup_configured: boolean;
};

export type WaAccountHealth = {
  connected: boolean;
  error?: string;
  health: {
    waba: { id: string; name: string | null; currency: string | null; account_review_status: string | null };
    phone: {
      display_phone_number: string | null;
      verified_name: string | null;
      quality_rating: string | null;
      messaging_limit_tier: string | null;
      throughput: string | null;
      name_status: string | null;
    };
    daily_messaging_limit: number | null;
    daily_messaging_limit_label: string;
    balance: { amount: string | null; currency: string | null } | null;
  } | null;
};

export type Tenant = {
  id: string;
  name: string;
  company_name: string | null;
  status: string;
  trial_ends_at: string | null;
};

export type User = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  address: string | null;
  avatar_url: string | null;
  is_super_admin: boolean;
  /** Platform BDM (business development manager) — tenant-less lead desk user. */
  is_bdm?: boolean;
  status: string;
  email_verified: boolean;
  roles: string[];
  permissions: string[];
  /** Enabled plan feature keys; null = no plan / super admin (no gating). */
  plan_features: string[] | null;
  /** Numeric plan limits (key => int, or null = unlimited). 0 = blocked. null map = no gating. */
  plan_limits: Record<string, number | null> | null;
  subscription: { status: string; plan_name: string; current_period_start: string | null; current_period_end: string | null } | null;
  tenant: Tenant | null;
  last_login_at: string | null;
};

export type BdmUser = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: string;
  last_login_at: string | null;
  created_at: string | null;
};

export type BdmLead = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  source: string;  // HOME | GBP | WHATSAPP | OTHER
  status: string;  // NEW | CONTACTED | FOLLOW_UP | INTERESTED | CONVERTED | LOST
  notes: string | null;
  last_contacted_at: string | null;
  follow_up_at: string | null;
  created_at: string | null;
};

export type BdmLeadsResponse = {
  leads: BdmLead[];
  sources: string[];
  statuses: string[];
  stats: {
    total: number;
    by_status: Record<string, number>;
    by_source: Record<string, number>;
    converted: number;
    new: number;
  };
};

export type CyclePrice = {
  key: string;
  label: string;
  months: number;
  list: number;          // undiscounted (struck-through)
  price: number;         // after the backend-managed cycle discount
  per_month: number;
  discount_percent: number;
};
export type PricingOffer = { active: boolean; label: string | null; ends_at: string | null };

export type PublicPlan = {
  id: string;
  name: string;
  description: string | null;
  billing_period: string;
  price: number;
  currency: string;
  trial_days: number;
  features: Record<string, boolean>;
  limits: Record<string, number | boolean>;
  cycle_prices: CyclePrice[];
};

export type AuthPayload = {
  user: User;
  token: string;
  token_type: string;
  expires_in: number;
};

/** Account-level Meta block on the WhatsApp number (billing/restriction/policy). */
export type WhatsAppAccountBlock = {
  code: string;
  message: string;
  at?: string | null;
  number?: string | null;
};

export type Conversation = {
  id: string;
  status: string;
  unread_count: number;
  is_bot_active: boolean;
  bot_paused?: boolean;
  bot_paused_until?: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  window_expires_at: string | null;
  window_open: boolean;
  contact?: { id: string; name: string | null; phone: string | null; wa_id: string; is_hot?: boolean; hot_reason?: string | null; hot_score?: number };
  phone_number?: { id: string; display_phone_number: string; verified_name: string | null };
  assigned_agent?: { id: string; name: string } | null;
  created_at: string | null;
};

export type PaginationMeta = { current_page: number; last_page: number; total: number; per_page?: number };

// ---- Subscription management ----
export type SubscriptionStatus = "active" | "expiring_soon" | "expired" | "inactive" | "renewed";

export type SubscriptionOverview = {
  total_clients: number;
  active: number;
  expiring_soon: number;
  expired: number;
  inactive: number;
  renewed: number;
};

export type AdminSubscriptionRow = {
  tenant_id: string;
  subscription_id: string | null;
  company: string | null;
  contact: string | null;
  plan_id: string | null;
  plan_name: string;
  billing_cycle: string;
  start_date: string | null;
  expiry_date: string | null;
  remaining_days: number | null;
  renewal_amount: number;
  renewal_amount_display: string;
  payment_status: string;
  status: SubscriptionStatus;
  account_active: boolean;
};

export type SubscriptionHistoryPayment = {
  number: string | null;
  plan: string | null;
  months: number | null;
  status: string;
  total: string;
  issued_at: string | null;
};

export type SubscriptionAuditEntry = {
  action: string;
  details: Record<string, unknown> | null;
  at: string | null;
};

export type SubscriptionNotifSettings = {
  reminder_days: number[];
  whatsapp_enabled: boolean;
  whatsapp_phone_uuid: string | null;
  whatsapp_template: string | null;
  whatsapp_language: string;
};

export type RenewalInfo = {
  status: SubscriptionStatus;
  expiry_date: string | null;
  remaining_days: number | null;
  renewal_amount: number;
  billing_cycle: string;
  needs_renewal: boolean;
};

export type SubscriptionNotificationData = {
  company?: string | null;
  plan?: string | null;
  billing_cycle?: string | null;
  expiry_date?: string | null;
  remaining_days?: number | null;
  status?: string | null;
  renewal_amount?: number | null;
};

export type ClientNotification = {
  id: string;
  event: string;
  title: string;
  body: string;
  data: SubscriptionNotificationData | null;
  read: boolean;
  created_at: string | null;
};

export type AdminNotification = ClientNotification & { client: string | null };

export type ContactItem = {
  id: string;
  phone: string;
  wa_id: string;
  name: string | null;
  email: string | null;
  company: string | null;
  tag_list?: string | null;
  is_hot?: boolean;
  hot_reason?: string | null;
  hot_score?: number;
  hot_at?: string | null;
  source: string | null;
  language: string | null;
  country: string | null;
  is_blocked: boolean;
  opted_out: boolean;
  last_interaction_at: string | null;
  tags?: TagItem[];
  assigned_agent?: { id: string; name: string } | null;
  conversations_count?: number;
  created_at: string | null;
};

export type TagItem = {
  id: string;
  name: string;
  color: string;
  contacts_count?: number;
};

export type TemplateItem = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  rejection_reason: string | null;
  quality_score: string | null;
  last_synced_at: string | null;
  components?: { type: string; format: string | null; text: string | null; buttons: unknown[] | null }[];
  waba?: { id: string; name: string };
  created_at: string | null;
};

export type TemplateButton = {
  type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER" | "COPY_CODE";
  text: string;
  url?: string;
  phone_number?: string;
  example?: string;
};

export type TemplateCreateBody = {
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY" | "AUTHENTICATION";
  waba_id?: string;
  header_format?: "NONE" | "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT";
  header_text?: string;
  header_handle?: string;
  body: string;
  body_example?: string[];
  footer?: string;
  buttons?: TemplateButton[];
};

export type BlacklistItem = {
  id: string;
  phone: string;
  name: string | null;
  reason: string | null;
  source: string;
  created_at: string | null;
};

export type BulkSend = {
  id: number;
  uuid: string;
  template_name: string;
  language: string;
  status: string;
  total: number;
  sent_count: number;
  delivered_count: number;
  failed_count: number;
  phone_number?: { id: string; display_phone_number: string } | null;
  created_at: string | null;
};

export type BulkSendRecipient = {
  id: number;
  phone: string;
  status: string;
  wamid: string | null;
  error_message: string | null;
  sent_at: string | null;
};

export type BulkSendDetail = BulkSend & {
  recipients: BulkSendRecipient[];
};

export type InboxMessage = {
  id: string;
  direction: "inbound" | "outbound";
  type: string;
  body: string | null;
  status: string;
  external_message_id: string | null;
  sender?: { id: string; name: string } | null;
  attachments?: { type: string; mime_type: string | null; file_name: string | null; file_size: number | null; caption: string | null; url: string | null }[];
  location?: { latitude: number | string | null; longitude: number | string | null; name: string | null; address: string | null } | null;
  error_code: string | null;
  error_message: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  created_at: string | null;
};

export type CampaignItem = {
  id: string;
  name: string;
  status: string;
  template?: { id: string; name: string; language: string } | null;
  phone_number?: { id: string; display_phone_number: string } | null;
  audience_filter: { tags?: string[]; source?: string } | null;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  failed_count: number;
  replied_count: number;
  created_at: string | null;
};

export type CampaignContactItem = {
  id: number;
  contact: { id: string; name: string | null; phone: string };
  status: string;
  resolved_variables: Record<string, string> | null;
  created_at: string | null;
};

export type CampaignDetail = CampaignItem & {
  contacts?: CampaignContactItem[];
  contacts_meta?: PaginationMeta;
};

export type DashboardStats = {
  total_contacts: number;
  total_conversations: number;
  open_conversations: number;
  messages_today: number;
  messages_this_week: number;
  messages_this_month: number;
  outbound_today: number;
  inbound_today: number;
  templates_approved: number;
  active_campaigns: number;
  total_campaigns: number;
};

export type DailyMessageStat = {
  date: string;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  inbound: number;
};

export type MessageStats = {
  daily: DailyMessageStat[];
  totals: {
    total_sent: number;
    total_delivered: number;
    total_read: number;
    total_failed: number;
    total_inbound: number;
    delivery_rate: number;
    read_rate: number;
  };
};

export type CampaignStat = {
  name: string;
  status: string;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  failed_count: number;
  delivery_rate: number;
  read_rate: number;
};

export type WfNodeData = {
  node_key: string;
  family: "trigger" | "condition" | "action" | "wait";
  type: string;
  config?: Record<string, unknown>;
  position_x: number;
  position_y: number;
  is_entry?: boolean;
};

export type WfEdgeData = {
  source_node_key: string;
  target_node_key: string;
  branch?: string;
  condition?: Record<string, unknown>;
};

export type WorkflowItem = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  trigger_type: string;
  trigger_config: Record<string, unknown> | null;
  version: number;
  activated_at: string | null;
  nodes_count?: number;
  executions_count?: number;
  created_at: string | null;
};

export type WorkflowDetail = WorkflowItem & {
  nodes: WfNodeData[];
  edges: WfEdgeData[];
};

export type WfExecution = {
  id: string;
  status: string;
  current_node_key: string | null;
  contact?: { id: string; name: string | null; phone: string } | null;
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
  created_at: string | null;
};

// Phase 14: Chatbot
export type ChatbotRuleItem = {
  id: string;
  keyword: string;
  match_type: string;
  response_text: string | null;
  buttons?: string[];
  response_type: string;
  template_name: string | null;
  media_url?: string | null;
  set_tag?: string | null;
  set_stage?: string | null;
  notify_agent?: boolean;
  priority: number;
  is_active: boolean;
};

export type GbpHours = { day: string; open: string; close: string; closed: boolean };
export type GbpProfile = {
  id: string | null;
  name: string;
  category: string;
  description: string;
  phone: string;
  chat_url: string;
  website: string;
  address: string;
  service_area: string[];
  hours: GbpHours[];
  special_hours: { date?: string; open?: string; close?: string; closed?: boolean }[];
  attributes: Record<string, string[]>;
  opening_date: string;
  labels: string[];
  review_url: string;
  share: { whatsapp: string; email: string; facebook: string };
  rating: number;
  review_count: number;
  is_verified: boolean;
  google_location_id: string | null;
};

export type GbpAutomationSettings = {
  auto_review_replies: boolean;
  auto_posts: boolean;
  auto_photos: boolean;
  qr_review_assist: boolean;
  reply_tone: string;
  post_frequency_days: number;
  post_queue_target: number;
  posts_per_week: number;
  last_run_at: string | null;
};
export type GbpBrand = {
  logo_url?: string; logo_path?: string;
  primary_color?: string; secondary_color?: string;
  tagline?: string; phone?: string; email?: string; website?: string;
  image_prompt?: string;
};
export type GbpAutomationResponse = {
  automation: GbpAutomationSettings;
  business: string | null;
  has_location: boolean;
  review_url: string | null;
  assist_url: string | null;
  assist_url_preview: string | null;
  brand?: GbpBrand;
};

export type LeadFlowStep = { trigger: string; action: string };
export type LeadPlaybook = {
  scenarios: { scenario: string; trigger: string; response: string; tag: string; auto: boolean }[];
  pipeline: string[];
  cadence: { stage: string; timing: string; channel: string }[];
  remarketing: string[];
  marketing: { landing: string[]; pitch: string[]; trust: string };
  ads: {
    meta: { angle: string; headline: string; text: string }[];
    google: string[];
    notes: string[];
  };
  competitive: { columns: string[]; rows: string[][]; takeaways: string[] };
};
export type LeadFlowStatus = { available?: boolean; installed: boolean; active: boolean; id: string | null; rules: number; steps: LeadFlowStep[]; playbook?: LeadPlaybook };

export type ChatbotItem = {
  id: string;
  name: string;
  is_active: boolean;
  is_lead_flow?: boolean;
  welcome_message: string | null;
  welcome_buttons?: string[];
  fallback_message: string | null;
  ai_enabled?: boolean;
  ai_instructions?: string | null;
  website_builder?: boolean;
  followup_enabled?: boolean;
  followup_message?: string | null;
  phone_number?: { id: string; display_phone_number: string } | null;
  rules_count?: number;
  created_at: string | null;
};

export type ChatbotDetail = ChatbotItem & {
  rules: ChatbotRuleItem[];
};

// Phase 15: Agents
export type AgentItem = {
  id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  roles: string[];
  active_conversations_count: number;
  total_handled: number;
};

export type AgentDetail = AgentItem & {
  conversations?: { id: string; contact_name: string | null; contact_phone: string; status: string; last_message_at: string | null }[];
};

export type AgentStat = {
  id: string;
  name: string;
  open: number;
  pending: number;
  resolved: number;
  closed: number;
  total: number;
};

// Phase 17: Billing
export type PlanItem = {
  id: string;
  name: string;
  description: string | null;
  billing_period: string;
  price: number;
  price_display: string;
  currency: string;
  trial_days: number;
  features: Record<string, boolean>;
  limits: Record<string, number>;
  cycle_prices?: CyclePrice[];
};

export type RazorpayOrder = {
  free: boolean;
  autopay?: boolean;
  subscription_id?: string;
  short_url?: string | null;
  subscription?: SubscriptionItem2;
  invoice?: InvoiceItem;
  order_id?: string;
  amount?: number;
  subtotal?: number;
  tax?: number;
  gst_rate?: number;
  currency?: string;
  key_id?: string;
  plan?: PlanItem;
};

export type BillingDetails = {
  name: string;
  email: string;
  phone: string;
  address?: string;
  gstin?: string;
};

export type AiProviderInfo = { has_key: boolean; key_source: "saved" | "env" | "none"; key_last4: string | null; model: string; model_default: string; balance?: number | null };
export type AiSettings = {
  is_active: boolean;
  active_provider: string | null;
  effective_provider: string | null;
  providers: Record<"gemini" | "anthropic" | "openai", AiProviderInfo>;
  gemini_image_model?: string;
  openai_image_model?: string;
  openai_image_models?: string[];
  can_generate_images?: boolean;
};
export type AiSettingsUpdate = {
  is_active?: boolean;
  active_provider?: string | null;
  gemini_model?: string; anthropic_model?: string; openai_model?: string;
  gemini_image_model?: string;
  openai_image_model?: string;
  gemini_api_key?: string; anthropic_api_key?: string; openai_api_key?: string;
  gemini_balance?: number | null; anthropic_balance?: number | null; openai_balance?: number | null;
};

export type AdminClient = {
  id: string;
  name: string;
  logo_url: string | null;
  website: string | null;
  sort_order: number;
  is_active: boolean;
};
export type PublicClient = { name: string; logo_url: string | null; website: string | null };

export type AdminWorkItem = {
  id: string;
  title: string;
  category: string;
  image_url: string | null;
  link: string | null;
  description: string | null;
  sort_order: number;
  is_active: boolean;
};
export type PublicWorkItem = { title: string; category: string; image_url: string | null; link: string | null; description: string | null };

export type AiMoney = { usd: number; inr: number };
export type AiUsageRow = {
  provider: string;
  model: string | null;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  images: number;
  cost_usd: number;
  cost_inr: number;
};
export type AiInsights = {
  range: string;
  usd_to_inr: number;
  totals: { range: AiMoney; today: AiMoney; month_to_date: AiMoney; all_time: AiMoney };
  by_provider: AiUsageRow[];
  by_model: AiUsageRow[];
  images: {
    count: number;
    calls: number;
    total: AiMoney;
    avg_per_image: AiMoney;
    by_provider: Record<string, {
      images: number;
      calls: number;
      cost_usd: number;
      cost_inr: number;
      per_image_usd: number;
      per_image_inr: number;
    }>;
    by_model: {
      provider: string;
      model: string | null;
      calls: number;
      images: number;
      cost_usd: number;
      cost_inr: number;
      per_image_usd: number;
      per_image_inr: number;
    }[];
  };
  daily: { date: string; cost_usd: number }[];
  active_provider: string | null;
  providers: Record<string, {
    has_key: boolean; model: string; active: boolean;
    balance_usd: number | null; balance_inr: number | null;
    spent_all_time_usd: number; remaining_usd: number | null; remaining_inr: number | null;
  }>;
  source: string;
  note: string;
};

export type RatingStat = { score: string; count: string };
export type SiteRatings = {
  app_store: RatingStat;
  google_play: RatingStat;
  google: RatingStat;
  trustpilot: RatingStat;
};

export type SiteSettings = {
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  facebook: string | null;
  instagram: string | null;
  youtube: string | null;
  linkedin: string | null;
  ratings?: SiteRatings;
};

export type InvoiceSettings = {
  company_name: string | null;
  address: string | null;
  gstin: string | null;
  email: string | null;
  phone: string | null;
  tax_details: string | null;
  invoice_prefix: string | null;
  gst_rate: number;
};

export type SupportTicket = {
  id: string;
  ticket_id: string;
  subject: string;
  description: string;
  priority: string;
  status: string;
  category: string | null;
  admin_reply: string | null;
  replied_at: string | null;
  resolved_at: string | null;
  user_name: string;
  user_email: string;
  tenant_name?: string;
  created_at: string | null;
};

export type SubscriptionItem2 = {
  id: string;
  status: string;
  plan: PlanItem | null;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancelled_at: string | null;
};

export type WalletInfo = {
  balance: string;
  balance_minor: number;
  reserved: string;
  currency: string;
  auto_recharge: boolean;
};

export type WalletTxn = {
  id: string;
  type: string;
  amount: string;
  amount_minor: number;
  balance_after: string;
  description: string | null;
  created_at: string | null;
};

export type ApiKeyItem = {
  id: number;
  name: string;
  company?: string;
  company_id?: string;
  owner_email?: string | null;
  last_used_at: string | null;
  created_at: string | null;
  masked: string;
};

export type InvoiceLineItem = { description: string; amount_minor: number };
export type InvoiceMeta = {
  seller?: { company_name?: string | null; address?: string | null; gstin?: string | null; email?: string | null; phone?: string | null; tax_details?: string | null };
  customer?: { name?: string; email?: string; phone?: string; address?: string; gstin?: string | null };
  gst_rate?: number;
  plan_name?: string;
  billing_period?: string;
  period_start?: string | null;
  period_end?: string | null;
};
export type InvoiceItem = {
  id: string;
  number: string | null;
  status: string;
  subtotal?: string;
  tax?: string;
  total: string;
  subtotal_minor?: number;
  tax_minor?: number;
  total_minor?: number;
  currency: string;
  line_items?: InvoiceLineItem[];
  meta?: InvoiceMeta;
  issued_at: string | null;
  paid_at: string | null;
  due_at: string | null;
};
