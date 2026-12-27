import { useId } from "react";
import { t } from "@zicode/studio-sdk";
import type { ImageBlock } from "./mail-image-preference";

export function MailImageBlockNotice({ status, retry, disabled }: {
  status: ImageBlock;
  retry: () => void;
  disabled?: boolean;
}) {
  const id = useId();
  const saving = status === "saving";
  return <div className="mail-image-choice">
    <p id={id} role={saving ? "status" : "alert"}>{t(saving ? "Blocking external images for this account…"
      : "External images are blocked in this window. Could not confirm that the setting was saved.")}</p>
    {!saving && <button type="button" className="ui-button ui-button--secondary" aria-describedby={id}
      disabled={disabled} onClick={retry}>{t("Retry saving block")}</button>}
  </div>;
}
