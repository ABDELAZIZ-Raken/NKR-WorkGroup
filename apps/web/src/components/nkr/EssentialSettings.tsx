// NKR WorkGroup: the few settings most people need, on one page. Everything else stays in the
// full settings, one click away in the menu.
import { useAtomValue } from "@effect/atom-react";
import { nativeLanguageName, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { useUpdatePrimarySettings, usePrimarySettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { primaryServerProvidersAtom } from "../../state/server";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { AiAvatar } from "./AiAvatar";
import { aiStatusOf } from "./aiStatus";
import { ConseilContextButton } from "./ConseilContext";
import { useConseilNotify } from "./ConseilNotifier";
import { DEPTHS, useDepth } from "./depth";

// The accounts the Conseil works with, as named in nkr/workflows/conseil.ts.
const AIS = [
  { speaker: "claude", name: "Claude", role: "Le chef", instanceId: "claudeAgent" },
  { speaker: "chatgpt", name: "ChatGPT", role: "Conseiller", instanceId: "codex" },
  { speaker: "gemini", name: "Gemini", role: "Conseiller", instanceId: "antigravity" },
] as const;

const THEMES = [
  { value: "system", label: "Comme Windows" },
  { value: "light", label: "Clair" },
  { value: "dark", label: "Sombre" },
] as const;

function Choice<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-44" aria-label={props.label}>
        <SelectValue>
          {props.options.find((option) => option.value === props.value)?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {props.options.map((option) => (
          <SelectItem hideIndicator key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function EssentialSettings() {
  const gt = useGT();
  const navigate = useNavigate();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const { appearanceMode, setAppearanceMode } = useTheme();
  const language = usePrimarySettings((settings) => settings.language);
  const updateSettings = useUpdatePrimarySettings();
  const [depth, setDepth] = useDepth();
  const [notify, setNotify] = useConseilNotify();
  const languages = [
    { value: SYSTEM_LANGUAGE as string, label: "Comme Windows" },
    ...SUPPORTED_LOCALES.map((locale) => ({
      value: locale as string,
      label: nativeLanguageName(locale),
    })),
  ];
  return (
    <SettingsPageContainer>
      <SettingsSection id="essentials-ai" title={gt("Tes trois IA")}>
        {AIS.map((ai) => {
          const status = aiStatusOf(
            providers.find((provider) => provider.instanceId === ai.instanceId),
          );
          return (
            <SettingsRow
              key={ai.speaker}
              title={
                <span className="flex items-center gap-2">
                  <AiAvatar speaker={ai.speaker} />
                  {ai.name}
                </span>
              }
              description={ai.role}
              control={
                providers.length === 0 ? null : (
                  <div className="flex items-center gap-3">
                    <span
                      className={
                        status.ok
                          ? "text-sm text-success-foreground"
                          : "text-sm text-warning-foreground"
                      }
                    >
                      {status.ok ? "✅" : "⚠️"} {status.label}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void navigate({ to: "/settings/providers" })}
                    >
                      {status.ok ? <T>Gérer</T> : <T>Régler</T>}
                    </Button>
                  </div>
                )
              }
            />
          );
        })}
      </SettingsSection>
      <SettingsSection id="essentials-conseil" title={gt("Le Conseil")}>
        <SettingsRow
          title={gt("Profondeur")}
          description={DEPTHS.find((option) => option.value === depth)?.hint}
          control={
            <Choice label={gt("Profondeur")} value={depth} options={DEPTHS} onChange={setDepth} />
          }
        />
        <SettingsRow
          title={gt("À retenir")}
          description={gt("Ce que les trois IA doivent toujours respecter, dans tous tes projets.")}
          control={<ConseilContextButton project={null} projectTitle={null} />}
        />
        <SettingsRow
          title={gt("Me prévenir")}
          description={gt("Une notification quand une réponse est prête ou que tu dois décider.")}
          control={
            <Switch
              checked={notify}
              aria-label={gt("Me prévenir")}
              onCheckedChange={(checked) => {
                setNotify(checked);
                if (
                  checked &&
                  typeof Notification !== "undefined" &&
                  Notification.permission === "default"
                ) {
                  void Notification.requestPermission().catch(() => undefined);
                }
              }}
            />
          }
        />
      </SettingsSection>
      <SettingsSection id="essentials-look" title={gt("Apparence")}>
        <SettingsRow
          title={gt("Clair ou sombre")}
          control={
            <Choice
              label={gt("Clair ou sombre")}
              value={appearanceMode}
              options={THEMES}
              onChange={(value) => void setAppearanceMode(value)}
            />
          }
        />
        <SettingsRow
          title={gt("Thèmes")}
          description={gt("Change les couleurs, le contraste et les polices de l'application.")}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => void navigate({ to: "/settings/appearance" })}
            >
              <T>Choisir un thème</T>
            </Button>
          }
        />
        <SettingsRow
          title={gt("Langue")}
          description={gt("Le Conseil parle toujours français.")}
          control={
            <Choice
              label={gt("Langue")}
              value={
                (SUPPORTED_LOCALES as ReadonlyArray<string>).includes(language)
                  ? language
                  : SYSTEM_LANGUAGE
              }
              options={languages}
              onChange={(value) => updateSettings({ language: value })}
            />
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
