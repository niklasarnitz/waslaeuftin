import {
  Modal,
  Platform,
  Text as RNText,
  useColorScheme,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Button, FieldGroup, Host, Picker, Text } from "@expo/ui";
import { buttonStyle, controlSize } from "@expo/ui/swift-ui/modifiers";

import { openExternalUrl } from "@waslaeuftin/expo/utils/open-url";
import {
  SEARCH_RADIUS_OPTIONS,
  useEnglish,
  useSettingsStore,
} from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";

interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
}

export function SettingsModal({ visible, onClose }: SettingsModalProps) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal
      onRequestClose={onClose}
    >
      {visible ? <SettingsModalContent onClose={onClose} /> : null}
    </Modal>
  );
}

function SettingsModalContent({
  onClose,
}: Pick<SettingsModalProps, "onClose">) {
  const primaryColor = usePrimaryColor();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";

  const searchRadiusKm = useSettingsStore((s) => s.searchRadiusKm);
  const setSearchRadiusKm = useSettingsStore((s) => s.setSearchRadiusKm);
  const english = useEnglish();
  const language = useSettingsStore((s) => s.language);
  const setLanguage = useSettingsStore((s) => s.setLanguage);
  const upcomingCountry = useSettingsStore((s) => s.upcomingCountry);
  const setUpcomingCountry = useSettingsStore((s) => s.setUpcomingCountry);

  const bgColor = isDark ? "#1C1C1E" : "#F2F2F7";
  const textColor = isDark ? "#FFFFFF" : "#000000";

  const selectRadius = (km: number) => {
    if (km === searchRadiusKm) return;
    if (Platform.OS === "ios") {
      void Haptics.selectionAsync();
    }
    setSearchRadiusKm(km);
  };

  return (
    <View style={{ flex: 1, backgroundColor: bgColor }}>
      {/* ── Header ── */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingTop: Platform.OS === "ios" ? 20 : 16,
          paddingBottom: 8,
        }}
      >
        <RNText style={{ color: textColor, fontSize: 20, fontWeight: "700" }}>
          {english ? "Settings" : "Einstellungen"}
        </RNText>
        <Host matchContents seedColor={primaryColor}>
          <Button
            label={english ? "Done" : "Fertig"}
            variant="text"
            onPress={onClose}
            modifiers={
              Platform.OS === "ios"
                ? [buttonStyle("glassProminent"), controlSize("large")]
                : undefined
            }
          />
        </Host>
      </View>

      {/* ── Native SwiftUI / Compose settings form ── */}
      <Host style={{ flex: 1 }} seedColor={primaryColor}>
        <FieldGroup>
          <FieldGroup.Section title={english ? "Language" : "Sprache"}>
            <Picker
              selectedValue={language}
              onValueChange={setLanguage}
              appearance="menu"
            >
              <Picker.Item
                label={english ? "System" : "Systemsprache"}
                value="system"
              />
              <Picker.Item label="Deutsch" value="de" />
              <Picker.Item label="English" value="en" />
            </Picker>
          </FieldGroup.Section>
          <FieldGroup.Section
            title={english ? "Up Next country" : "Land für Demnächst"}
          >
            <Picker
              selectedValue={upcomingCountry}
              onValueChange={setUpcomingCountry}
              appearance="menu"
            >
              <Picker.Item
                label={english ? "Automatic" : "Automatisch"}
                value="auto"
              />
              <Picker.Item
                label={english ? "Germany" : "Deutschland"}
                value="DE"
              />
              <Picker.Item
                label={english ? "Austria" : "Österreich"}
                value="AT"
              />
              <Picker.Item
                label={english ? "United Kingdom" : "Vereinigtes Königreich"}
                value="GB"
              />
              <Picker.Item label={english ? "Ireland" : "Irland"} value="IE" />
              <Picker.Item label={english ? "Italy" : "Italien"} value="IT" />
              <Picker.Item
                label={english ? "Denmark" : "Dänemark"}
                value="DK"
              />
            </Picker>
            <FieldGroup.SectionFooter>
              <Text>
                {english
                  ? "Choose the country for upcoming cinema releases. Automatic uses your location, time zone or device region."
                  : "Wähle das Land für kommende Kinostarts. Automatisch verwendet deinen Standort, deine Zeitzone oder deine Geräteregion."}
              </Text>
            </FieldGroup.SectionFooter>
          </FieldGroup.Section>
          <FieldGroup.Section title={english ? "Search radius" : "Suchradius"}>
            <FieldGroup.SectionFooter>
              <Text>
                {english
                  ? "How far away can cinemas be for ‘Films near you’?"
                  : "Wie weit dürfen Kinos für „Filme in deiner Nähe“ entfernt sein?"}
              </Text>
            </FieldGroup.SectionFooter>
            <Picker
              selectedValue={searchRadiusKm}
              onValueChange={selectRadius}
              appearance="menu"
            >
              {SEARCH_RADIUS_OPTIONS.map((km) => (
                <Picker.Item key={km} label={`${km} km`} value={km} />
              ))}
            </Picker>
          </FieldGroup.Section>

          <FieldGroup.Section
            title={english ? "Legal & privacy" : "Rechtliches & Datenschutz"}
          >
            <Button
              label={english ? "Legal notice" : "Impressum"}
              variant="text"
              onPress={() =>
                void openExternalUrl("https://waslaeuft.in/legal#impressum")
              }
            />
            <Button
              label={english ? "Privacy policy" : "Datenschutzerklärung"}
              variant="text"
              onPress={() =>
                void openExternalUrl("https://waslaeuft.in/legal#datenschutz")
              }
            />
            <FieldGroup.SectionFooter>
              <Text>
                {english
                  ? "Film data and posters are provided by The Movie Database (TMDB). WasLäuftIn is not endorsed or certified by TMDB."
                  : "Filmdaten & Poster werden von The Movie Database (TMDB) bereitgestellt. WasLäuftIn wird nicht von TMDB unterstützt oder zertifiziert."}
              </Text>
            </FieldGroup.SectionFooter>
          </FieldGroup.Section>
        </FieldGroup>
      </Host>
    </View>
  );
}
