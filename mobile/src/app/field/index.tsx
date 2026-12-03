import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { LanguageSwitch } from "@/components/language-switch";
import { TabHero } from "@/components/tab-hero";
import { StopPill } from "@/components/stop-pill";
import { Button, Card, Empty, ErrorText, H2, Loading, Muted, Screen } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { FIELD_ROLES, flushLeads, navigate, pendingLeads, todayIST, type FieldRoute } from "@/lib/field";
import { dateIST } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { must, useLoad } from "@/lib/use-load";

const ROUTE_SELECT =
  "id, route_date, name, status, planned_km, route_stops(id, route_id, stop_order, status, note, arrived_at, finished_at, village:villages(id, name, taluka, district, lat, lng), leads(count))";

/** Field work home: today's route village by village, and leads waiting for network. */
export default function FieldHome() {
  const { t } = useI18n();
  const { ready, session, profile, signOut } = useAuth();
  const [waiting, setWaiting] = useState(0);
  const [sending, setSending] = useState(false);
  const today = todayIST();

  const { data, error, refreshing, refresh } = useLoad(async () => {
    const [routes, shops] = await Promise.all([
      supabase
        .from("field_routes")
        .select(ROUTE_SELECT)
        .eq("assigned_to", session?.user.id ?? "")
        .gte("route_date", today)
        .order("route_date")
        .order("name")
        .limit(8),
      supabase
        .from("leads")
        .select("id", { count: "exact", head: true })
        .eq("created_by", session?.user.id ?? "")
        .gte("created_at", `${today}T00:00:00+05:30`),
    ]);
    const all = (must(routes) as unknown as FieldRoute[]).map((r) => ({
      ...r,
      route_stops: [...r.route_stops].sort((a, b) => a.stop_order - b.stop_order),
    }));
    return { today: all.filter((r) => r.route_date === today), later: all.filter((r) => r.route_date > today), shopsToday: shops.count ?? 0 };
  });

  // Send leads saved without network whenever this screen comes back into view.
  useFocusEffect(
    useCallback(() => {
      pendingLeads().then((q) => setWaiting(q.length));
      flushLeads().then(setWaiting).catch(() => {});
    }, []),
  );

  async function sendNow() {
    setSending(true);
    setWaiting(await flushLeads());
    setSending(false);
    refresh();
  }

  if (ready && (!session || !profile || !FIELD_ROLES.includes(profile.role))) return <Redirect href="/" />;

  return (
    <Screen padded={false} edges={["bottom"]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <TabHero title={t("fieldWork")}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.white, fontSize: 16, fontWeight: "700" }}>
              {t("hello")}, {profile?.full_name ?? ""}
            </Text>
            <Text style={{ color: colors.blueLight }}>{dateIST(new Date().toISOString())}</Text>
          </View>
          <Pressable onPress={() => router.push("/field/shops")} style={{ alignItems: "center", backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 }}>
            <Text style={{ color: colors.yellow, fontSize: 22, fontWeight: "800" }}>{data?.shopsToday ?? "–"}</Text>
            <Text style={{ color: colors.white, fontSize: 12 }}>{t("shopsToday")}</Text>
          </Pressable>
        </View>
      </TabHero>

      <View style={{ paddingHorizontal: 16 }}>
        {waiting > 0 && (
          <Card style={{ backgroundColor: colors.orangeLight }}>
            <Text style={{ color: colors.orange, fontWeight: "700", marginBottom: 8 }}>{t("waitingToSend").replace("{n}", String(waiting))}</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button small title={t("sendNow")} onPress={sendNow} loading={sending} />
              <Button small variant="secondary" title={t("myShops")} onPress={() => router.push("/field/shops")} />
            </View>
          </Card>
        )}
        <ErrorText>{error}</ErrorText>
        {!data ? (
          error ? null : <Loading />
        ) : data.today.length === 0 ? (
          <Card>
            <H2>{t("todayRoute")}</H2>
            <Empty text={t("noRouteToday")} />
          </Card>
        ) : (
          data.today.map((r) => <TodayRoute key={r.id} route={r} />)
        )}

        {data && data.later.length > 0 && (
          <>
            <H2>{t("upcomingRoutes")}</H2>
            {data.later.map((r) => (
              <Card key={r.id}>
                <Text style={{ fontWeight: "700", fontSize: 15 }}>
                  {dateIST(r.route_date)} · {r.name}
                </Text>
                <Muted>
                  {r.route_stops.length} {t("villages")}: {r.route_stops.map((s) => s.village.name).join(", ")}
                </Muted>
              </Card>
            ))}
          </>
        )}

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 16 }}>
          <LanguageSwitch />
          <Button small variant="ghost" title={t("logOut")} onPress={signOut} />
        </View>
      </View>
    </Screen>
  );
}

function TodayRoute({ route }: { route: FieldRoute }) {
  const { t } = useI18n();
  const stops = route.route_stops;
  const finished = stops.filter((s) => s.status !== "pending").length;
  const next = stops.filter((s) => s.status === "pending");
  return (
    <>
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: "800", color: colors.text }}>{route.name}</Text>
            <Muted>
              {stops.length} {t("villages")}
              {route.planned_km ? ` · ${route.planned_km} ${t("kmPlanned")}` : ""}
            </Muted>
          </View>
          <Text style={{ fontSize: 22, fontWeight: "800", color: colors.blue }}>
            {finished}/{stops.length}
          </Text>
        </View>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.blueLight, marginVertical: 12, overflow: "hidden" }}>
          <View style={{ height: 8, width: `${stops.length ? (finished / stops.length) * 100 : 0}%`, backgroundColor: colors.green }} />
        </View>
        {next.length ? (
          <Button title={t("navigateNext")} variant="yellow" onPress={() => navigate(next.map((s) => s.village))} />
        ) : (
          <Text style={{ color: colors.green, fontWeight: "700" }}>{t("routeFinished")}</Text>
        )}
      </Card>
      <Card style={{ padding: 0, overflow: "hidden" }}>
        {stops.map((s) => (
          <Pressable
            key={s.id}
            onPress={() => router.push({ pathname: "/field/stop/[id]", params: { id: s.id } })}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              padding: 14,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              backgroundColor: pressed ? colors.blueLight : colors.white,
            })}
          >
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                marginRight: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: s.status === "pending" ? colors.blueLight : colors.greenLight,
              }}
            >
              {s.status === "pending" ? (
                <Text style={{ fontWeight: "800", color: colors.blue }}>{s.stop_order}</Text>
              ) : (
                <Ionicons name="checkmark" size={18} color={colors.green} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>{s.village.name}</Text>
              <Muted>
                {(s.leads[0]?.count ?? 0) > 0 ? `🏪 ${s.leads[0].count} · ` : ""}
                {s.village.taluka ?? ""}
              </Muted>
            </View>
            <StopPill status={s.status} />
          </Pressable>
        ))}
      </Card>
    </>
  );
}
