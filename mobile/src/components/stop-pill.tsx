import { Pill } from "@/components/ui";
import type { StopStatus } from "@/lib/field";
import { useI18n } from "@/lib/i18n";
import { colors } from "@/lib/theme";

export function StopPill({ status }: { status: StopStatus }) {
  const { t } = useI18n();
  const look = {
    pending: [t("stopPending"), colors.grey, colors.greyLight],
    done: [t("stopDone"), colors.green, colors.greenLight],
    partial: [t("stopPartial"), "#8A6100", colors.yellowLight],
    skipped: [t("stopSkipped"), colors.red, colors.redLight],
  }[status];
  return <Pill label={look[0]} fg={look[1]} bg={look[2]} />;
}

