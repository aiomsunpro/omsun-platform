import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { Button, Card, Chip, ErrorText, Field, Muted, Screen, styles } from "@/components/ui";
import { confirm, notify, pickFile } from "@/lib/documents";
import { findSimilarShops, getPosition, newId, saveLead, type NewLead, type Position, type SimilarShop } from "@/lib/field";
import { cleanMobile, dateIST, isMobile } from "@/lib/format";
import { useI18n, type StringKey } from "@/lib/i18n";
import { errorText } from "@/lib/supabase";
import { colors } from "@/lib/theme";

const SHOP_TYPES: { key: StringKey; value: string }[] = [
  { key: "typeKirana", value: "Kirana" },
  { key: "typeXerox", value: "Xerox / Print" },
  { key: "typeMobile", value: "Mobile Shop" },
  { key: "typeMedical", value: "Medical" },
  { key: "typePan", value: "Pan Shop" },
  { key: "typeCsc", value: "CSC / Online Centre" },
  { key: "typeOther", value: "Other" },
];

const INTEREST: { key: StringKey; value: NewLead["stage"] }[] = [
  { key: "stageInterested", value: "interested" },
  { key: "stageFollowUp", value: "follow_up" },
  { key: "stageNotInterested", value: "not_interested" },
];

function inDays(n: number) {
  return new Date(Date.now() + 5.5 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
}

/** Quick form for one shop: about a minute per counter. Location is taken on its own. */
export default function NewShopLead() {
  const { stopId, village } = useLocalSearchParams<{ stopId?: string; village?: string }>();
  const { t } = useI18n();
  const [shopName, setShopName] = useState("");
  const [owner, setOwner] = useState("");
  const [mobile, setMobile] = useState("");
  const [shopType, setShopType] = useState<string | null>(null);
  const [stage, setStage] = useState<NewLead["stage"] | null>(null);
  const [followDays, setFollowDays] = useState(3);
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [pos, setPos] = useState<Position | null>(null);
  const [gps, setGps] = useState<"reading" | "ok" | "none">("reading");
  const [similar, setSimilar] = useState<SimilarShop[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const clientId = useRef(newId());

  async function readGps() {
    setGps("reading");
    const p = await getPosition();
    setPos(p);
    setGps(p ? "ok" : "none");
  }
  useEffect(() => {
    let live = true;
    getPosition().then((p) => {
      if (!live) return;
      setPos(p);
      setGps(p ? "ok" : "none");
    });
    return () => {
      live = false;
    };
  }, []);

  // Warn about a shop already added: same mobile, or right here.
  const digits = cleanMobile(mobile);
  useEffect(() => {
    const key = isMobile(digits) ? digits : "";
    if (!key && !pos) return;
    let live = true;
    const timer = setTimeout(() => {
      findSimilarShops(key, pos).then((r) => live && setSimilar(r));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [digits, pos]);

  async function takePhoto() {
    const f = await pickFile("camera");
    if (f) setPhoto(f.uri);
  }

  async function save() {
    setProblem(null);
    if (!shopName.trim()) return setProblem(t("shopRequired"));
    if (!isMobile(digits)) return setProblem(t("invalidMobile"));
    if (!stage) return setProblem(t("chooseInterest"));
    if (similar.length && !(await confirm(t("duplicateTitle"), similar.map(describe).join("\n\n"), t("saveAnyway"), t("cancel")))) return;
    setSaving(true);
    try {
      const result = await saveLead({
        client_id: clientId.current,
        shop_name: shopName.trim(),
        full_name: owner.trim(),
        mobile: digits,
        business_type: shopType,
        stage,
        next_follow_up_on: stage === "follow_up" ? inDays(followDays) : null,
        notes: notes.trim() || null,
        route_stop_id: stopId ?? null,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        gps_accuracy_m: pos?.accuracy != null ? Math.round(pos.accuracy) : null,
        photo_uri: photo,
        saved_at: new Date().toISOString(),
      });
      notify(result === "sent" ? t("leadSaved") : t("leadQueued"));
      router.back();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  function describe(s: SimilarShop) {
    const why = s.reason === "same_mobile" ? t("duplicateSameMobile") : t("duplicateNearby").replace("{m}", String(s.distance_m ?? ""));
    const who = s.kind === "retailer" ? t("alreadyRetailer") : `${t("addedBy")} ${s.added_by ?? "—"}, ${dateIST(s.added_on)}`;
    return `${s.shop_name || s.owner_name} (${s.village ?? ""})\n${why} · ${who}`;
  }

  return (
    <Screen>
      {village ? <Muted style={{ marginBottom: 8 }}>{village}</Muted> : null}

      <Pressable onPress={gps === "reading" ? undefined : readGps} style={{ marginBottom: 12 }}>
        <Text style={{ color: gps === "ok" ? colors.green : gps === "none" ? colors.orange : colors.muted, fontWeight: "600" }}>
          📍{" "}
          {gps === "reading"
            ? t("gpsReading")
            : gps === "ok"
              ? t("gpsSaved").replace("{m}", String(Math.round(pos?.accuracy ?? 0)))
              : t("gpsMissing")}
        </Text>
      </Pressable>

      <Field label={t("shopName")} value={shopName} onChangeText={setShopName} autoCapitalize="words" />
      <Field label={t("ownerName")} value={owner} onChangeText={setOwner} autoCapitalize="words" />
      <Field label={t("mobile")} value={mobile} onChangeText={setMobile} keyboardType="phone-pad" maxLength={14} />

      {similar.length > 0 && (
        <Card style={{ backgroundColor: colors.orangeLight }}>
          <Text style={{ color: colors.orange, fontWeight: "800", marginBottom: 6 }}>⚠ {t("duplicateTitle")}</Text>
          {similar.map((s) => (
            <Text key={`${s.kind}-${s.id}`} style={{ color: colors.text, marginBottom: 6 }}>
              {describe(s)}
            </Text>
          ))}
        </Card>
      )}

      <Text style={styles.label}>{t("shopType")}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
        {SHOP_TYPES.map((s) => (
          <Chip key={s.value} label={t(s.key)} active={shopType === s.value} onPress={() => setShopType(s.value)} />
        ))}
      </ScrollView>

      <Text style={styles.label}>{t("interest")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        {INTEREST.map((s) => (
          <Chip key={s.value} label={t(s.key)} active={stage === s.value} onPress={() => setStage(s.value)} />
        ))}
      </View>

      {stage === "follow_up" && (
        <>
          <Text style={styles.label}>{t("followUpOn")}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            {([1, 3, 7] as const).map((d) => (
              <Chip
                key={d}
                label={t(d === 1 ? "tomorrow" : d === 3 ? "inThreeDays" : "nextWeek")}
                active={followDays === d}
                onPress={() => setFollowDays(d)}
              />
            ))}
          </View>
        </>
      )}

      <Text style={styles.label}>{t("shopPhoto")}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 }}>
        {photo ? <Image source={{ uri: photo }} style={{ width: 96, height: 96, borderRadius: 12 }} /> : null}
        <Button small variant="secondary" title={photo ? t("retakePhoto") : `📷 ${t("takePhoto")}`} onPress={takePhoto} />
      </View>

      <Field label={t("leadNote")} value={notes} onChangeText={setNotes} multiline placeholder={t("leadNoteHint")} />

      <ErrorText>{problem}</ErrorText>
      <Button title={t("saveShop")} onPress={save} loading={saving} />
    </Screen>
  );
}
