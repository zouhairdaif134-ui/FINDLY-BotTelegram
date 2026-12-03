import { getSupabase } from "../lib/supabase.js";
import { recordAdminMutation } from "../lib/admin-audit.js";

const FIELDS = "id, telegram_user_id, username, first_name, last_name, language_code, is_active, first_seen_at, last_seen_at";
const MINIAPP_EVENT_PAGE_SIZE = 1000;

export async function getUsers(env, botId = null) {
  const supabase = getSupabase(env);
  const [
    { data: bots, error: botsError },
    { data: memberships, error: membershipsError }
  ] = await Promise.all([
    supabase.from("bots").select("id, slug, name"),
    supabase.from("user_bots").select("user_id, bot_id, first_seen_at, last_seen_at")
  ]);

  if (botsError) throw botsError;
  if (membershipsError) throw membershipsError;

  const botById = new Map((bots || []).map((bot) => [bot.id, bot]));
  const membershipsByUser = new Map();
  for (const membership of memberships || []) {
    const bot = botById.get(membership.bot_id);
    if (!bot) continue;
    const list = membershipsByUser.get(membership.user_id) || [];
    list.push({
      bot_id: membership.bot_id,
      slug: bot.slug,
      name: bot.name,
      first_seen_at: membership.first_seen_at,
      last_seen_at: membership.last_seen_at
    });
    membershipsByUser.set(membership.user_id, list);
  }

  let usersQuery = supabase
    .from("telegram_users")
    .select(FIELDS)
    .order("last_seen_at", { ascending: false });
  if (botId) {
    const userIds = (memberships || [])
      .filter((item) => item.bot_id === botId)
      .map((item) => item.user_id);
    if (!userIds.length) return [];
    usersQuery = usersQuery.in("id", userIds);
  }

  const { data: visibleUsers, error: usersError } = await usersQuery;
  if (usersError) throw usersError;
  if (!visibleUsers?.length) return [];

  const miniappLastSeenByUser = new Map();
  const botInteractionUsers = new Map([
    ["findly", new Set()],
    ["movies", new Set()]
  ]);
  const USER_ID_BATCH_SIZE = 100;

  for (let userOffset = 0; userOffset < visibleUsers.length; userOffset += USER_ID_BATCH_SIZE) {
    const userIds = visibleUsers.slice(userOffset, userOffset + USER_ID_BATCH_SIZE).map((user) => user.id);
    let eventOffset = 0;

    while (true) {
      const { data: miniappEvents, error: miniappError } = await supabase
        .from("analytics_events")
        .select("user_id, bot_id, event_type, created_at")
        .in("user_id", userIds)
        .in("event_type", ["miniapp_opened", "message", "callback_query"])
        .order("created_at", { ascending: false })
        .range(eventOffset, eventOffset + MINIAPP_EVENT_PAGE_SIZE - 1);

      if (miniappError) throw miniappError;

      for (const event of miniappEvents || []) {
        if (!event.user_id) continue;
        if (event.event_type === "miniapp_opened") {
          if (!miniappLastSeenByUser.has(event.user_id)) {
            miniappLastSeenByUser.set(event.user_id, event.created_at);
          }
        } else if (event.event_type === "message" || event.event_type === "callback_query") {
          const bot = botById.get(event.bot_id);
          const usersForBot = botInteractionUsers.get(bot?.slug);
          if (usersForBot) usersForBot.add(event.user_id);
        }
      }

      if (!miniappEvents || miniappEvents.length < MINIAPP_EVENT_PAGE_SIZE) break;
      eventOffset += MINIAPP_EVENT_PAGE_SIZE;
    }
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
      master_interacted: botInteractionUsers.get("findly").has(user.id),
      watch_interacted: botInteractionUsers.get("movies").has(user.id),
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
