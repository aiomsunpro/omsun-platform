import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, Text, View } from "react-native";
import { Button, Card, Empty, ErrorText, H2, ListItem, Loading, Muted, Pill, Screen } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { confirm } from "@/lib/documents";
import { discardLead, flushLeads, pendingLeads, type NewLead } from "@/lib/field";
import { dateIST } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { must, useLoad } from "@/lib/use-load";

type Shop = {
  id: string;
  shop_name: string | null;
  full_name: string;
  mobile: string;
  stage: string;
  village: string | null;
  created_at: string;
};

const STAGE_KEY = { interested: "stageInterested", follow_up: "stageFollowUp", not_interested: "stageNotInterested" } as const;

/** The member's shops from the last 7 days, and any still waiting on the phone. */
export default function MyShops() {
  const { t } = useI18n();
  const { session } = useAuth();
  const [waiting, setWaiting] = useState<NewLead[]>([]);
  const [sending, setSending] = useState(false);

  const { data, error, refreshing, refresh } = useLoad(async () => {
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    return must(
      await supabase
        .from("leads")
        .select("id, shop_name, full_name, mobile, stage, village, created_at")
        .eq("created_by", session?.user.id ?? "")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(500),
    ) as Shop[];
  });

  const loadWaiting = useCallback(() => {
    pendingLeads().then(setWaiting);
  }, []);
  useFocusEffect(loadWaiting);

  async function sendNow() {
    setSending(true);
    await flushLeads();
    setSending(false);
    loadWaiting();
    refresh();
  }

  async function discard(l: NewLead) {
    if (!(await confirm(t("discard"), t("discardConfirm"), t("discard"), t("cancel")))) return;
    await discardLead(l.client_id);
    loadWaiting();
  }

  // group by day
  const days = new Map<string, Shop[]>();
  for (const s of data ?? []) {
    const d = dateIST(s.created_at);
    days.set(d, [...(days.get(d) ?? []), s]);
  }

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {waiting.length > 0 && (
        <>
          <H2>{t("waitingToSend").replace("{n}", String(waiting.length))}</H2>
          <Card style={{ padding: 0, overflow: "hidden" }}>
            {waiting.map((l) => (
              <View key={l.client_id} style={{ borderBottomWidth: 1, borderBottomColor: colors.border, padding: 14 }}>
                <Text style={{ fontWeight: "700", fontSize: 15 }}>{l.shop_name}</Text>
                <Muted>
                  {l.full_name} · {l.mobile} · {dateIST(l.saved_at, true)}
                </Muted>
                {l.last_error ? (
                  <Text style={{ color: colors.red, marginTop: 4 }}>
                    {t("couldNotSend")}: {l.last_error}
                  </Text>
                ) : null}
                <View style={{ alignItems: "flex-start", marginTop: 8 }}>
                  <Button small variant="danger" title={t("discard")} onPress={() => discard(l)} />
                </View>
              </View>
            ))}
          </Card>
          <Button title={t("sendNow")} onPress={sendNow} loading={sending} />
        </>
      )}

      <H2>{t("last7Days")}</H2>
      <ErrorText>{error}</ErrorText>
      {!data ? (
        error ? null : <Loading />
      ) : data.length === 0 ? (
        <Empty text={t("noShopsYet")} />
      ) : (
        [...days.entries()].map(([day, shops]) => (
          <View key={day}>
            <Muted style={{ marginTop: 8, marginBottom: 6, fontWeight: "700" }}>
              {day} · {shops.length}
            </Muted>
            <Card style={{ padding: 0, overflow: "hidden" }}>
              {shops.map((s) => (
                <ListItem
                  key={s.id}
                  title={s.shop_name || s.full_name}
                  subtitle={[s.full_name, s.mobile, s.village].filter(Boolean).join(" · ")}
                  right={
                    s.stage in STAGE_KEY ? (
                      <Pill
                        label={t(STAGE_KEY[s.stage as keyof typeof STAGE_KEY])}
                        fg={s.stage === "not_interested" ? colors.grey : colors.green}
                        bg={s.stage === "not_interested" ? colors.greyLight : colors.greenLight}
                      />
                    ) : null
                  }
                />
              ))}
            </Card>
          </View>
        ))
      )}
    </Screen>
  );
}
