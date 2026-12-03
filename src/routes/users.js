import { getSupabase } from "../lib/supabase.js";
import { recordAdminMutation } from "../lib/admin-audit.js";

const FIELDS = "id, telegram_user_id, username, first_name, last_name, language_code, is_active, first_seen_at, last_seen_at";
const MINIAPP_EVENT_PAGE_SIZE = 1000;

export async function getUsers(env, botId = null) {
  const supabase = getSupabase(env);
  const [
    { data: bots, error: botsError },
    { data: memberships, error: membershipsError },
    { data: users, error: usersError }
  ] = await Promise.all([
    supabase.from("bots").select("id, slug, name"),
    supabase.from("user_bots").select("user_id, bot_id, first_seen_at, last_seen_at"),
    supabase.from("telegram_users").select(FIELDS).order("last_seen_at", { ascending: false })
  ]);

  if (botsError) throw botsError;
  if (membershipsError) throw membershipsError;
  if (usersError) throw usersError;

  const botById = new Map((bots || []).map((bot) => [bot.id, bot]));
  const membershipsByUser = new Map();
  for (const membership of memberships || []) {
    const bot = botById.get(membership.bot_id);
    if (!bot) continue;
    const list = membershipsByUser.get(membership.user_id) || [];
    list.push({
      slug: bot.slug,
      name: bot.name,
      first_seen_at: membership.first_seen_at,
      last_seen_at: membership.last_seen_at
    });
    membershipsByUser.set(membership.user_id, list);
  }

  const visibleUsers = botId
    ? (users || []).filter((user) =>
        (membershipsByUser.get(user.id) || []).some((item) =>
          (memberships || []).some((membership) =>
            membership.user_id === user.id && membership.bot_id === botId
          )
        )
      )
    : (users || []);

  const miniappLastSeenByUser = new Map();
  let eventOffset = 0;
  while (true) {
    const { data: miniappEvents, error: miniappError } = await supabase
      .from("analytics_events")
      .select("user_id, created_at")
      .eq("event_type", "miniapp_opened")
      .not("user_id", "is", null)
      .order("created_at", { ascending: false })
      .range(eventOffset, eventOffset + MINIAPP_EVENT_PAGE_SIZE - 1);

    if (miniappError) throw miniappError;

    for (const event of miniappEvents || []) {
      if (event.user_id && !miniappLastSeenByUser.has(event.user_id)) {
        miniappLastSeenByUser.set(event.user_id, event.created_at);
      }
    }

    if (!miniappEvents || miniappEvents.length < MINIAPP_EVENT_PAGE_SIZE) break;
    eventOffset += MINIAPP_EVENT_PAGE_SIZE;
  }

  return visibleUsers.map((user) => {
    const userMemberships = membershipsByUser.get(user.id) || [];
    const botSlugs = userMemberships.map((item) => item.slug);
    const miniappLastSeenAt = miniappLastSeenByUser.get(user.id) || null;
    return {
      ...user,
      bot_slugs: botSlugs,
      bot_names: userMemberships.map((item) => item.name),
      bot_memberships: userMemberships,
      master_started: botSlugs.includes("findly"),
      watch_started: botSlugs.includes("movies"),
      miniapp_visited: Boolean(miniappLastSeenAt),
      miniapp_last_seen_at: miniappLastSeenAt
    };
  });
}

export async function updateUser(env, id, body, actor) {
  if (!id) throw new Error("User id is required");
  const updates = {};
  if (typeof body?.is_active === "boolean") updates.is_active = body.is_active;
  if (!Object.keys(updates).length) throw new Error("No supported fields to update");
  return recordAdminMutation(env, actor, {
    action: updates.is_active ? "telegram_user.activate" : "telegram_user.deactivate",
    entityType: "telegram_user", entityId: id, operation: "update", payload: updates
  });
}
