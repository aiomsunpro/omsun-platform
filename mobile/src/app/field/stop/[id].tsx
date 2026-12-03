import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";
import { StopPill } from "@/components/stop-pill";
import { Button, Card, Chip, Empty, ErrorText, Field, H2, ListItem, Loading, Muted, Pill, Screen } from "@/components/ui";
import { notify } from "@/lib/documents";
import { getPosition, navigate, pendingLeads, type RouteStop, type StopStatus, type Village } from "@/lib/field";
import { dateIST } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { errorText, supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { must, useLoad } from "@/lib/use-load";

type Shop = { id: string; shop_name: string | null; full_name: string; mobile: string; stage: string; created_at: string };

const STAGE_KEY = { interested: "stageInterested", follow_up: "stageFollowUp", not_interested: "stageNotInterested" } as const;

/** One village on the route: arrive, add the shops pitched, then mark it done, partly done or skipped. */
export default function StopScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [finishing, setFinishing] = useState<StopStatus | null>(null);
  const [note, setNote] = useState("");

  const { data, error, refreshing, refresh, reload } = useLoad(async () => {
    const stop = must(
      await supabase
        .from("route_stops")
        .select("id, route_id, stop_order, status, note, arrived_at, finished_at, village:villages(id, name, taluka, district, lat, lng)")
        .eq("id", id)
        .single(),
    ) as unknown as Omit<RouteStop, "leads">;
    const [siblings, shops, waiting] = await Promise.all([
      supabase
        .from("route_stops")
        .select("id, stop_order, status, village:villages(id, name, taluka, district, lat, lng)")
        .eq("route_id", stop.route_id)
        .order("stop_order"),
      supabase.from("leads").select("id, shop_name, full_name, mobile, stage, created_at").eq("route_stop_id", id).order("created_at"),
      pendingLeads(),
    ]);
    const rest = (must(siblings) as unknown as { id: string; stop_order: number; status: StopStatus; village: Village }[]).filter(
      (s) => s.status === "pending" && s.id !== id,
    );
    return {
      stop,
      nextStops: [...rest.filter((s) => s.stop_order > stop.stop_order), ...rest.filter((s) => s.stop_order < stop.stop_order)],
      shops: must(shops) as Shop[],
      waiting: waiting.filter((l) => l.route_stop_id === id),
    };
  }, id);

  async function update(patch: Record<string, unknown>, what: string) {
    setBusy(what);
    setProblem(null);
    const { error: e } = await supabase.from("route_stops").update(patch).eq("id", id);
    setBusy(null);
    if (e) {
      setProblem(errorText(e));
      return false;
    }
    await reload();
    return true;
  }

  async function arrive() {
    setBusy("arrive");
    const pos = await getPosition();
    setBusy(null);
    if (!pos) notify(t("locationOff"));
    await update(pos ? { check_lat: pos.lat, check_lng: pos.lng } : { arrived_at: new Date().toISOString() }, "arrive");
  }

  async function finish(status: StopStatus) {
    if (status !== "done" && !note.trim()) {
      setProblem(t("stopNoteRequired"));
      return;
    }
    const patch: Record<string, unknown> = { status, note: note.trim() || null };
    if (!data?.stop.arrived_at) {
      const pos = await getPosition();
      if (pos) Object.assign(patch, { check_lat: pos.lat, check_lng: pos.lng });
      else patch.arrived_at = new Date().toISOString();
    }
    if (await update(patch, status)) {
      setFinishing(null);
      setNote("");
      const next = data?.nextStops[0];
      if (next) router.replace({ pathname: "/field/stop/[id]", params: { id: next.id } });
      else router.back();
    }
  }

  if (!data) {
    return (
      <Screen>
        <ErrorText>{error}</ErrorText>
        {!error && <Loading />}
      </Screen>
    );
  }
  const { stop, shops, waiting, nextStops } = data;
  const v = stop.village;

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Stack.Screen options={{ title: v.name }} />
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 22, fontWeight: "800", color: colors.text }}>
              {stop.stop_order}. {v.name}
            </Text>
            <Muted>{[v.taluka, v.district].filter(Boolean).join(", ")}</Muted>
          </View>
          <StopPill status={stop.status} />
        </View>
        {stop.arrived_at ? (
          <Muted style={{ marginTop: 8 }}>
            {t("arrivedAt")}: {dateIST(stop.arrived_at, true)}
          </Muted>
        ) : null}
        {stop.note ? <Muted style={{ marginTop: 4 }}>{stop.note}</Muted> : null}
        <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
          <View style={{ flex: 1 }}>
            <Button title={t("navigate")} variant="secondary" onPress={() => navigate([v])} />
          </View>
          {!stop.arrived_at && (
            <View style={{ flex: 1 }}>
              <Button title={t("arrived")} onPress={arrive} loading={busy === "arrive"} />
            </View>
          )}
        </View>
      </Card>

      <Button
        title={`+ ${t("addShop")}`}
        variant="yellow"
        onPress={() => router.push({ pathname: "/field/lead", params: { stopId: id, village: v.name } })}
      />

      <H2>
        {t("shopsHere")} ({shops.length + waiting.length})
      </H2>
      <Card style={{ padding: 0, overflow: "hidden" }}>
        {shops.length + waiting.length === 0 ? (
          <Empty text={t("noShopsYet")} />
        ) : (
          <>
            {shops.map((s) => (
              <ListItem
                key={s.id}
                title={s.shop_name || s.full_name}
                subtitle={`${s.full_name} · ${s.mobile}`}
                right={
                  s.stage in STAGE_KEY ? (
                    <Muted>{t(STAGE_KEY[s.stage as keyof typeof STAGE_KEY])}</Muted>
                  ) : null
                }
              />
            ))}
            {waiting.map((s) => (
              <ListItem
                key={s.client_id}
                title={s.shop_name}
                subtitle={`${s.full_name} · ${s.mobile}`}
                right={<Pill label={t("notSentYet")} fg={colors.orange} bg={colors.orangeLight} />}
              />
            ))}
          </>
        )}
      </Card>

      <ErrorText>{problem}</ErrorText>
      {finishing && finishing !== "done" ? (
        <Card>
          <Field label={t("stopNote")} value={note} onChangeText={setNote} multiline autoFocus />
          <Button title={finishing === "partial" ? t("markPartial") : t("markSkipped")} onPress={() => finish(finishing)} loading={busy === finishing} />
          <Button title={t("cancel")} variant="ghost" onPress={() => setFinishing(null)} />
        </Card>
      ) : (
        <View style={{ marginTop: 8 }}>
          <Button
            title={`✓ ${t("markDone")}${nextStops.length ? ` → ${t("nextVillage")}` : ""}`}
            onPress={() => finish("done")}
            loading={busy === "done"}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Chip label={t("markPartial")} active={false} onPress={() => setFinishing("partial")} />
            <Chip label={t("markSkipped")} active={false} onPress={() => setFinishing("skipped")} />
          </View>
        </View>
      )}
      {nextStops[0] ? (
        <Muted style={{ marginTop: 16 }}>
          {t("nextVillage")}: {nextStops[0].village.name}
        </Muted>
      ) : null}
    </Screen>
  );
}
