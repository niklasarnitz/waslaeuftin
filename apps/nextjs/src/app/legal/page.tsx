import type { Metadata } from "next";

import { EnglishLegal } from "@waslaeuftin/app/legal/EnglishLegal";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export async function generateMetadata(): Promise<Metadata> {
  const english = await getEnglish();
  return {
    title: english
      ? "Legal information | wasläuft.in"
      : "Rechtliche Informationen | wasläuft.in",
    description: english
      ? "Privacy and legal information about wasläuft.in."
      : "Datenschutz und rechtliche Informationen zu wasläuft.in.",
    alternates: { canonical: "/legal" },
  };
}

export default async function Legal() {
  const english = await getEnglish();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center justify-center space-y-4 p-4 wrap-anywhere">
      {english ? (
        <EnglishLegal />
      ) : (
        <>
          <div className="text-3xl font-bold">Rechtliche Informationen</div>

          <div className="border-border/70 bg-muted/40 text-muted-foreground max-w-3xl rounded-xl border px-4 py-3 text-center text-sm">
            Hinweis zu Filmcovern: Die Rechte an Filmcovern, Postern und
            sonstigem Bildmaterial liegen bei den jeweiligen Filmstudios bzw.
            Rechteinhabern.
          </div>

          <h1 id="datenschutz" className="text-2xl font-semibold">
            Datenschutz
          </h1>
          <div className="text-center">
            Mit der folgenden Datenschutzerklärung möchten wir Sie darüber
            aufklären, welche Arten Ihrer personenbezogenen Daten (nachfolgend
            auch kurz als &quot; Daten&quot; bezeichnet) wir zu welchen Zwecken
            und in welchem Umfang verarbeiten. Die Datenschutzerklärung gilt für
            alle von uns durchgeführten Verarbeitungen personenbezogener Daten,
            sowohl im Rahmen der Erbringung unserer Leistungen als auch
            insbesondere dieser Website.
            <br />
            <br />
            Die verwendeten Begriffe sind nicht geschlechtsspezifisch.
            <br />
            <br />
            Stand: 28. Dezember 2026
            <br />
            <br />
            Die Merkliste wird in Ihrem Browser gespeichert. Für ein optionales
            Konto speichern wir eine zufällige Kennung, die Passkey-Kennung, den
            öffentlichen Schlüssel und einen Sicherheitszähler. Biometrische
            Daten erhalten wir nicht. Für die Anmeldung setzen wir ein
            kurzlebiges Cookie (zwei Minuten) und ein Sitzungscookie (bis zu 30
            Tage). Für einen optionalen Einmalcode zur Wiederherstellung
            speichern wir nur dessen Hashwert. Beim Einlösen ersetzen wir den
            Passkey und beenden alle bisherigen Sitzungen. Erst nach Aktivierung
            des automatischen Abgleichs speichern wir Filmnummern aus unserem
            Katalog im Konto. Änderungen an Ihrer Merkliste werden dann auch auf
            andere verbundene Geräte übertragen. Separat können Sie gespeicherte
            Gebiete mit Namen, Koordinaten und Radius, Kinofavoriten und
            Ausschlüsse, Sprach-, Format-, Genre- und Programmeinstellungen
            abgleichen. Der aktuelle Gerätestandort wird nicht mit dem Konto
            abgeglichen. Wenn Sie Kinoabende für eine Sitzung aktivieren,
            verknüpfen wir neue Abstimmungen und Stimmen mit Ihrem Konto,
            bestehende nur auf Wunsch. Unter „Konto verwalten“ können Sie das
            Konto samt Sitzungen, Vorlieben, Verknüpfungen und Filmnummern
            löschen. Lokale Daten bleiben erhalten. Abstimmungen und Stimmen
            bleiben bis zum Ablauf bestehen.
            <br />
            <br />
            Nur wenn Sie die Verbindung in Trackerr freigeben, gleichen wir
            beide Filmmerklisten über TMDB-Filmnummern ab. Trackerr übermittelt
            dazu Filmnummern und Titel. Wir lesen weder Bewertungen noch
            Tagebucheinträge. Filme ohne TMDB-Filmnummer bleiben lokal. Für die
            Verbindung speichern wir eine Kennung und eine auf die Merkliste
            beschränkte Zugriffsberechtigung für bis zu 90 Tage in Cookies. Sie
            können die Verbindung jederzeit über die Merkliste oder in Trackerr
            trennen. Beide Listen bleiben dabei erhalten. Die lokale Kopie lässt
            sich über die Website-Daten Ihres Browsers löschen.
            <br />
            <br />
            Empfehlungen unter „Für dich“ entstehen in Ihrem Browser aus Ihren
            Vorlieben und dem aktuellen Kinoprogramm. Dort können Sie die lokal
            gespeicherten Lieblingsgenres zurücksetzen und den Vergleich mit
            Genres Ihrer Merkliste ausschalten. Wir nutzen keinen
            Wiedergabeverlauf.
            <br />
            <br />
            Bei einem Kinoabend sehen alle mit dem Link Ihren gewählten Namen
            und Ihre Antworten. Eine zufällige Kennung im Browser ermöglicht
            Änderungen. Persönliche Hinweise berechnet Ihr Browser. Wenn Sie
            einen Favoriten markieren, speichern wir zusätzlich den gewählten
            Termin auf unserem Server. Andere sehen nur den gemeinsamen
            Vorschlag, sobald alle mitmachen. Sie können den Stern entfernen und
            Ihre Stimme erneut speichern. Bei Bearbeitung durch den Veranstalter
            oder Festlegung des Termins löschen wir die Favoriten, nach Ablauf
            die gesamte Abstimmung.
            <br />
            <br />
            Kino-Abos speichern Ihre Suche und bereits gesehene Treffer in
            diesem Browser. Für die Suche senden wir Kinonummern, Filter und den
            optionalen Filmtitel an unseren Server. Wenn Sie den Abgleich für
            Suchen aktivieren, speichern wir diese Kriterien mit einer
            zufälligen Suchkennung im Konto, bis Sie die Suche oder das Konto
            löschen. Gesehene Treffer und Push-Einstellungen werden nicht ins
            Konto übernommen. Beim Trennen bleiben beide Listen erhalten. Beim
            Löschen einer synchronisierten Suche beenden andere verbundene
            Browser deren Push-Abo beim nächsten Abgleich. Nur für aktivierte
            Push-Mitteilungen speichern wir separat die Suchkriterien, den
            Rhythmus, bereits gemeldete Termine und die Push-Adresse mit den
            zugehörigen Schlüsseln. Der Push-Dienst Ihres Browsers übermittelt
            die verschlüsselten Nachrichten. Sie können Push für jede Suche in
            der Merkliste ausschalten oder die Suche löschen. Ohne Erneuerung
            löschen wir die Push-Daten nach 180 Tagen. Trackerr erhält diese
            Daten nicht.
            <br />
            <br />
            Bei erteilter Standortfreigabe übermittelt die Website die vom
            Browser gelieferten Koordinaten an unseren Server, um Entfernungen
            zu berechnen und Kinos und Städte in der Nähe anzuzeigen. Die
            Genauigkeit hängt vom Gerät und den Freigabeeinstellungen ab. Die
            Suche nach Stadt, Kino oder Film funktioniert auch ohne
            Standortfreigabe. Die Freigabe lässt sich jederzeit in den
            Browsereinstellungen widerrufen.
            <br />
            <br />
            Wenn Sie die Sprache wechseln, speichern wir Ihre Auswahl für ein
            Jahr im Cookie „language“. Ohne dieses Cookie verwenden wir die
            Spracheinstellungen Ihres Browsers.
            <br />
            <br />
            Inhaltsübersicht
            <br />
            Präambel
            <br />
            Verantwortlicher
            <br />
            Übersicht der Verarbeitungen
            <br />
            Maßgebliche Rechtsgrundlagen
            <br />
            Sicherheitsmaßnahmen
            <br />
            Löschung von Daten
            <br />
            Rechte der betroffenen Personen
            <br />
            Bereitstellung des Onlineangebots und Webhosting
            <br />
            Webanalyse, Monitoring und Optimierung
            <br />
            Änderung und Aktualisierung der Datenschutzerklärung
            <br />
            Begriffsdefinitionen
            <br />
            Verantwortlicher
            <br />
            Niklas Arnitz
            <br />
            Postfach 1173
            <br />
            76448 Durmersheim
            <br />
            <br />
            E-Mail-Adresse: niklas(EMAIL-SYMBOL)arnitz(DOT)email
            <br />
            Übersicht der Verarbeitungen
            <br />
            Die nachfolgende Übersicht fasst die Arten der verarbeiteten Daten
            und die Zwecke ihrer Verarbeitung zusammen und verweist auf die
            betroffenen Personen.
            <br />
            <br />
            Arten der verarbeiteten Daten
            <br />
            Kontaktdaten.
            <br />
            Inhaltsdaten.
            <br />
            Nutzungsdaten.
            <br />
            Meta-, Kommunikations- und Verfahrensdaten.
            <br />
            Kategorien betroffener Personen
            <br />
            Kommunikationspartner.
            <br />
            Nutzer.
            <br />
            Zwecke der Verarbeitung
            <br />
            Kontaktanfragen und Kommunikation.
            <br />
            Sicherheitsmaßnahmen.
            <br />
            Reichweitenmessung.
            <br />
            Verwaltung und Beantwortung von Anfragen.
            <br />
            Feedback.
            <br />
            Profile mit nutzerbezogenen Informationen.
            <br />
            Bereitstellung unseres Onlineangebotes und Nutzerfreundlichkeit.
            <br />
            Informationstechnische Infrastruktur.
            <br />
            Maßgebliche Rechtsgrundlagen
            <br />
            Maßgebliche Rechtsgrundlagen nach der DSGVO: Im Folgenden erhalten
            Sie eine Übersicht der Rechtsgrundlagen der DSGVO, auf deren Basis
            wir personenbezogene Daten verarbeiten. Bitte nehmen Sie zur
            Kenntnis, dass neben den Regelungen der DSGVO nationale
            Datenschutzvorgaben in Ihrem bzw. unserem Wohn- oder Sitzland gelten
            können. Sollten ferner im Einzelfall speziellere Rechtsgrundlagen
            maßgeblich sein, teilen wir Ihnen diese in der Datenschutzerklärung
            mit.
            <br />
            <br />
            Berechtigte Interessen (Art. 6 Abs. 1 S. 1 lit. f) DSGVO) - die
            Verarbeitung ist zur Wahrung der berechtigten Interessen des
            Verantwortlichen oder eines Dritten notwendig, vorausgesetzt, dass
            die Interessen, Grundrechte und Grundfreiheiten der betroffenen
            Person, die den Schutz personenbezogener Daten verlangen, nicht
            überwiegen.
            <br />
            Nationale Datenschutzregelungen in Deutschland: Zusätzlich zu den
            Datenschutzregelungen der DSGVO gelten nationale Regelungen zum
            Datenschutz in Deutschland. Hierzu gehört insbesondere das Gesetz
            zum Schutz vor Missbrauch personenbezogener Daten bei der
            Datenverarbeitung (Bundesdatenschutzgesetz – BDSG). Das BDSG enthält
            insbesondere Spezialregelungen zum Recht auf Auskunft, zum Recht auf
            Löschung, zum Widerspruchsrecht, zur Verarbeitung besonderer
            Kategorien personenbezogener Daten, zur Verarbeitung für andere
            Zwecke und zur Übermittlung sowie automatisierten
            Entscheidungsfindung im Einzelfall einschließlich Profiling. Ferner
            können Landesdatenschutzgesetze der einzelnen Bundesländer zur
            Anwendung gelangen.
            <br />
            <br />
            Sicherheitsmaßnahmen
            <br />
            Wir treffen nach Maßgabe der gesetzlichen Vorgaben unter
            Berücksichtigung des Stands der Technik, der Implementierungskosten
            und der Art, des Umfangs, der Umstände und der Zwecke der
            Verarbeitung sowie der unterschiedlichen
            Eintrittswahrscheinlichkeiten und des Ausmaßes der Bedrohung der
            Rechte und Freiheiten natürlicher Personen geeignete technische und
            organisatorische Maßnahmen, um ein dem Risiko angemessenes
            Schutzniveau zu gewährleisten.
            <br />
            <br />
            Zu den Maßnahmen gehören insbesondere die Sicherung der
            Vertraulichkeit, Integrität und Verfügbarkeit von Daten durch
            Kontrolle des physischen und elektronischen Zugangs zu den Daten als
            auch des sie betreffenden Zugriffs, der Eingabe, der Weitergabe, der
            Sicherung der Verfügbarkeit und ihrer Trennung. Des Weiteren haben
            wir Verfahren eingerichtet, die eine Wahrnehmung von
            Betroffenenrechten, die Löschung von Daten und Reaktionen auf die
            Gefährdung der Daten gewährleisten. Ferner berücksichtigen wir den
            Schutz personenbezogener Daten bereits bei der Entwicklung bzw.
            Auswahl von Hardware, Software sowie Verfahren entsprechend dem
            Prinzip des Datenschutzes, durch Technikgestaltung und durch
            datenschutzfreundliche Voreinstellungen.
            <br />
            <br />
            Sicherung von Online-Verbindungen durch
            TLS-/SSL-Verschlüsselungstechnologie (HTTPS): Um die Daten der
            Nutzer, die über unsere Online-Dienste übertragen werden, vor
            unerlaubten Zugriffen zu schützen, setzen wir auf die
            TLS-/SSL-Verschlüsselungstechnologie. Secure Sockets Layer (SSL) und
            Transport Layer Security (TLS) sind die Eckpfeiler der sicheren
            Datenübertragung im Internet. Diese Technologien verschlüsseln die
            Informationen, die zwischen der Website oder App und dem Browser des
            Nutzers (oder zwischen zwei Servern) übertragen werden, wodurch die
            Daten vor unbefugtem Zugriff geschützt sind. TLS, als die
            weiterentwickelte und sicherere Version von SSL, gewährleistet, dass
            alle Datenübertragungen den höchsten Sicherheitsstandards
            entsprechen. Wenn eine Website durch ein SSL-/TLS-Zertifikat
            gesichert ist, wird dies durch die Anzeige von HTTPS in der URL
            signalisiert. Dies dient als ein Indikator für die Nutzer, dass ihre
            Daten sicher und verschlüsselt übertragen werden.
            <br />
            <br />
            Löschung von Daten
            <br />
            Die von uns verarbeiteten Daten werden nach Maßgabe der gesetzlichen
            Vorgaben gelöscht, sobald deren zur Verarbeitung erlaubten
            Einwilligungen widerrufen werden oder sonstige Erlaubnisse entfallen
            (z. B. wenn der Zweck der Verarbeitung dieser Daten entfallen ist
            oder sie für den Zweck nicht erforderlich sind). Sofern die Daten
            nicht gelöscht werden, weil sie für andere und gesetzlich zulässige
            Zwecke erforderlich sind, wird deren Verarbeitung auf diese Zwecke
            beschränkt. D. h., die Daten werden gesperrt und nicht für andere
            Zwecke verarbeitet. Das gilt z. B. für Daten, die aus handels- oder
            steuerrechtlichen Gründen aufbewahrt werden müssen oder deren
            Speicherung zur Geltendmachung, Ausübung oder Verteidigung von
            Rechtsansprüchen oder zum Schutz der Rechte einer anderen
            natürlichen oder juristischen Person erforderlich ist. Unsere
            Datenschutzhinweise können ferner weitere Angaben zu der
            Aufbewahrung und Löschung von Daten beinhalten, die für die
            jeweiligen Verarbeitungen vorrangig gelten.
            <br />
            <br />
            Rechte der betroffenen Personen
            <br />
            Rechte der betroffenen Personen aus der DSGVO: Ihnen stehen als
            Betroffene nach der DSGVO verschiedene Rechte zu, die sich
            insbesondere aus Art. 15 bis 21 DSGVO ergeben:
            <br />
            <br />
            Widerspruchsrecht: Sie haben das Recht, aus Gründen, die sich aus
            Ihrer besonderen Situation ergeben, jederzeit gegen die Verarbeitung
            der Sie betreffenden personenbezogenen Daten, die aufgrund von Art.
            6 Abs. 1 lit. e oder f DSGVO erfolgt, Widerspruch einzulegen; dies
            gilt auch für ein auf diese Bestimmungen gestütztes Profiling.
            Werden die Sie betreffenden personenbezogenen Daten verarbeitet, um
            Direktwerbung zu betreiben, haben Sie das Recht, jederzeit
            Widerspruch gegen die Verarbeitung der Sie betreffenden
            personenbezogenen Daten zum Zwecke derartiger Werbung einzulegen;
            dies gilt auch für das Profiling, soweit es mit solcher
            Direktwerbung in Verbindung steht.
            <br />
            Widerrufsrecht bei Einwilligungen: Sie haben das Recht, erteilte
            Einwilligungen jederzeit zu widerrufen.
            <br />
            Auskunftsrecht: Sie haben das Recht, eine Bestätigung darüber zu
            verlangen, ob betreffende Daten verarbeitet werden und auf Auskunft
            über diese Daten sowie auf weitere Informationen und Kopie der Daten
            entsprechend den gesetzlichen Vorgaben.
            <br />
            Recht auf Berichtigung: Sie haben entsprechend den gesetzlichen
            Vorgaben das Recht, die Vervollständigung der Sie betreffenden Daten
            oder die Berichtigung der Sie betreffenden unrichtigen Daten zu
            verlangen.
            <br />
            Recht auf Löschung und Einschränkung der Verarbeitung: Sie haben
            nach Maßgabe der gesetzlichen Vorgaben das Recht, zu verlangen, dass
            Sie betreffende Daten unverzüglich gelöscht werden, bzw. alternativ
            nach Maßgabe der gesetzlichen Vorgaben eine Einschränkung der
            Verarbeitung der Daten zu verlangen.
            <br />
            Recht auf Datenübertragbarkeit: Sie haben das Recht, Sie betreffende
            Daten, die Sie uns bereitgestellt haben, nach Maßgabe der
            gesetzlichen Vorgaben in einem strukturierten, gängigen und
            maschinenlesbaren Format zu erhalten oder deren Übermittlung an
            einen anderen Verantwortlichen zu fordern.
            <br />
            Beschwerde bei Aufsichtsbehörde: Sie haben unbeschadet eines
            anderweitigen verwaltungsrechtlichen oder gerichtlichen
            Rechtsbehelfs das Recht auf Beschwerde bei einer Aufsichtsbehörde,
            insbesondere in dem Mitgliedstaat ihres gewöhnlichen
            Aufenthaltsorts, ihres Arbeitsplatzes oder des Orts des mutmaßlichen
            Verstoßes, wenn Sie der Ansicht sind, dass die Verarbeitung der Sie
            betreffenden personenbezogenen Daten gegen die Vorgaben der DSGVO
            verstößt.
            <br />
            Bereitstellung des Onlineangebots und Webhosting
            <br />
            Wir verarbeiten die Daten der Nutzer, um ihnen unsere Online-Dienste
            zur Verfügung stellen zu können. Zu diesem Zweck verarbeiten wir die
            IP-Adresse des Nutzers, die notwendig ist, um die Inhalte und
            Funktionen unserer Online-Dienste an den Browser oder das Endgerät
            der Nutzer zu übermitteln.
            <br />
            <br />
            Verarbeitete Datenarten: Nutzungsdaten (z. B. besuchte Webseiten,
            Interesse an Inhalten, Zugriffszeiten). Meta-, Kommunikations- und
            Verfahrensdaten (z. B. IP-Adressen, Zeitangaben,
            Identifikationsnummern, Einwilligungsstatus).
            <br />
            Betroffene Personen: Nutzer (z. B. Webseitenbesucher, Nutzer von
            Onlinediensten).
            <br />
            Zwecke der Verarbeitung: Bereitstellung unseres Onlineangebotes und
            Nutzerfreundlichkeit; Informationstechnische Infrastruktur (Betrieb
            und Bereitstellung von Informationssystemen und technischen Geräten
            (Computer, Server etc.).). Sicherheitsmaßnahmen.
            <br />
            Rechtsgrundlagen: Berechtigte Interessen (Art. 6 Abs. 1 S. 1 lit. f)
            DSGVO).
            <br />
            Weitere Hinweise zu Verarbeitungsprozessen, Verfahren und Diensten:
            <br />
            <br />
            Bereitstellung Onlineangebot auf eigener/ dedizierter
            Serverhardware: Für die Bereitstellung unseres Onlineangebotes
            nutzen wir von uns betriebene Serverhardware sowie den damit
            verbundenen Speicherplatz, die Rechenkapazität und die Software;
            Rechtsgrundlagen: Berechtigte Interessen (Art. 6 Abs. 1 S. 1 lit. f)
            DSGVO).
            <br />
            Erhebung von Zugriffsdaten und Logfiles: Der Zugriff auf unser
            Onlineangebot wird in Form von so genannten &quot;
            Server-Logfiles&quot; protokolliert. Zu den Serverlogfiles können
            die Adresse und Name der abgerufenen Webseiten und Dateien, Datum
            und Uhrzeit des Abrufs, übertragene Datenmengen, Meldung über
            erfolgreichen Abruf, Browsertyp nebst Version, das Betriebssystem
            des Nutzers, Referrer URL (die zuvor besuchte Seite) und im
            Regelfall IP-Adressen und der anfragende Provider gehören. Die
            Serverlogfiles können zum einen zu Zwecken der Sicherheit eingesetzt
            werden, z. B., um eine Überlastung der Server zu vermeiden
            (insbesondere im Fall von missbräuchlichen Angriffen, sogenannten
            DDoS-Attacken) und zum anderen, um die Auslastung der Server und
            ihre Stabilität sicherzustellen; Rechtsgrundlagen: Berechtigte
            Interessen (Art. 6 Abs. 1 S. 1 lit. f) DSGVO). Löschung von Daten:
            Logfile-Informationen werden für die Dauer von maximal 30 Tagen
            gespeichert und danach gelöscht oder anonymisiert. Daten, deren
            weitere Aufbewahrung zu Beweiszwecken erforderlich ist, sind bis zur
            endgültigen Klärung des jeweiligen Vorfalls von der Löschung
            ausgenommen.
            <br />
            Hetzner: Leistungen auf dem Gebiet der Bereitstellung von
            informationstechnischer Infrastruktur und verbundenen
            Dienstleistungen (z. B. Speicherplatz und/oder Rechenkapazitäten);
            Dienstanbieter: Hetzner Online GmbH, Industriestr. 25, 91710
            Gunzenhausen, Deutschland; Rechtsgrundlagen: Berechtigte Interessen
            (Art. 6 Abs. 1 S. 1 lit. f) DSGVO); Website:
            https://www.hetzner.com; Datenschutzerklärung:
            https://www.hetzner.com/de/rechtliches/datenschutz.
            Auftragsverarbeitungsvertrag:
            https://docs.hetzner.com/de/general/general-terms-and-conditions/data-privacy-faq/.
            <br />
            <br />
            Diese Website nutzt eine selbst gehostete Umami Installation zur
            Datenanalyse.
            <br />
            <br />
            Umami ist eine open source, auf Datenschutz ausgerichtete
            Alternative zu Google Analytics.
            <br />
            <br />
            So können die zur Analyse benötigten Daten erfasst und gleichzeitig
            die Privatspäre der Nutzer:innen respektiert werden.
            <br />
            <br />
            Umami verwendet keine Cookies im Tracking-Code und ist mit der
            Datenschutz-Grundverordnung (DSGVO) konform.
            <br />
            <br />
            Umami sammelt keine persönlich identifizierbaren Informationen und
            anonymisiert alle gesammelten Daten. So können die Nutzer:innen
            nicht identifiziert werden und werden nicht über verschiedene
            Websites hinweg verfolgt.
            <br />
            <br />
            Verarbeitete Datenarten: Nutzungsdaten (z. B. besuchte Webseiten,
            Interesse an Inhalten, Zugriffszeiten). Meta-, Kommunikations- und
            Verfahrensdaten (z. B. IP-Adressen, Zeitangaben,
            Identifikationsnummern, Einwilligungsstatus).
            <br />
            Betroffene Personen: Nutzer (z. B. Webseitenbesucher, Nutzer von
            Onlinediensten).
            <br />
            Zwecke der Verarbeitung: Reichweitenmessung (z. B.
            Zugriffsstatistiken, Erkennung wiederkehrender Besucher). Profile
            mit nutzerbezogenen Informationen (Erstellen von Nutzerprofilen).
            <br />
            Sicherheitsmaßnahmen: IP-Masking (Pseudonymisierung der IP-Adresse).
            <br />
            <br />
            <strong id="fehlerdiagnose">
              Technische Fehlerdiagnose mit Bugsink
            </strong>
            <br />
            Wir nutzen für Website und mobile App eine selbst betriebene
            Bugsink-Installation auf unserem europäischen Server, um technische
            Fehler zu erkennen und die Zuverlässigkeit des Angebots zu
            verbessern. Bugsink dient nicht zur Verhaltensanalyse oder zur
            Erstellung von Nutzerprofilen. Die Sentry-Programmbibliotheken
            dienen dabei nur der Übermittlung an unseren Server; Fehlerberichte
            werden nicht an den Sentry-Cloud-Dienst geschickt.
            <br />
            Vor dem Versand werden Fehlerberichte auf Fehlerkategorie,
            Fehlerzeitpunkt, zufällige Kennung des einzelnen Berichts, gekürzte
            Code-Dateinamen mit Zeilenpositionen, App-Version soweit verfügbar
            und die Unterscheidung Website/Server/App reduziert.
            Fehlermeldungstexte, Kontokennungen, E-Mail-Adressen, Standorte,
            Suchbegriffe, URLs mit Parametern, Anfrageinhalte, Header, Cookies,
            Nutzungsverläufe und lokale Variablen werden nicht in die Berichte
            übernommen. Bildschirmaufnahmen, Session Replay, Leistungsprofile
            und native Speicherabbilder sind deaktiviert. In der mobilen App
            werden ausschließlich JavaScript-Fehler gemeldet.
            <br />
            Die IP-Adresse wird technisch für die HTTPS-Verbindung verarbeitet,
            aber nicht als Nutzerkennung in Fehlerberichten gespeichert.
            Diagnoseberichte werden im stündlichen Löschlauf nach 14 Tagen
            entfernt. Das Verfahren setzt keine Analyse-Cookies oder dauerhaften
            Diagnose-Nutzerkennungen. Aktivierte Do-Not-Track- und
            Global-Privacy-Control-Signale werden im Browser berücksichtigt.
            <br />
            Rechtsgrundlage für die auf technische Fehler beschränkte
            Verarbeitung ist unser berechtigtes Interesse an einem sicheren und
            zuverlässigen Angebot (Art. 6 Abs. 1 lit. f DSGVO). Sie können der
            Verarbeitung aus Gründen, die sich aus Ihrer besonderen Situation
            ergeben, widersprechen (Art. 21 DSGVO). Für Auskunft, Löschung und
            weitere Betroffenenrechte wenden Sie sich an den oben genannten
            Verantwortlichen. Die rechtlichen Angaben zum Hosting und zu den
            Auftragsverarbeitern gelten auch für diesen Dienst.
            <br />
            <br />
            Änderung und Aktualisierung der Datenschutzerklärung
            <br />
            Wir bitten Sie, sich regelmäßig über den Inhalt unserer
            Datenschutzerklärung zu informieren. Wir passen die
            Datenschutzerklärung an, sobald die Änderungen der von uns
            durchgeführten Datenverarbeitungen dies erforderlich machen. Wir
            informieren Sie, sobald durch die Änderungen eine
            Mitwirkungshandlung Ihrerseits (z. B. Einwilligung) oder eine
            sonstige individuelle Benachrichtigung erforderlich wird.
            <br />
            <br />
            Sofern wir in dieser Datenschutzerklärung Adressen und
            Kontaktinformationen von Unternehmen und Organisationen angeben,
            bitten wir zu beachten, dass die Adressen sich über die Zeit ändern
            können und bitten die Angaben vor Kontaktaufnahme zu prüfen.
            <br />
            <br />
            Begriffsdefinitionen
            <br />
            In diesem Abschnitt erhalten Sie eine Übersicht über die in dieser
            Datenschutzerklärung verwendeten Begrifflichkeiten. Soweit die
            Begrifflichkeiten gesetzlich definiert sind, gelten deren
            gesetzliche Definitionen. Die nachfolgenden Erläuterungen sollen
            dagegen vor allem dem Verständnis dienen.
            <br />
            <br />
            Personenbezogene Daten: &quot; Personenbezogene Daten&quot; sind
            alle Informationen, die sich auf eine identifizierte oder
            identifizierbare natürliche Person (im Folgenden &quot; betroffene
            Person&quot; ) beziehen; als identifizierbar wird eine natürliche
            Person angesehen, die direkt oder indirekt, insbesondere mittels
            Zuordnung zu einer Kennung wie einem Namen, zu einer Kennnummer, zu
            Standortdaten, zu einer Online-Kennung (z. B. Cookie) oder zu einem
            oder mehreren besonderen Merkmalen identifiziert werden kann, die
            Ausdruck der physischen, physiologischen, genetischen, psychischen,
            wirtschaftlichen, kulturellen oder sozialen Identität dieser
            natürlichen Person sind.
            <br />
            Profile mit nutzerbezogenen Informationen: Die Verarbeitung von
            &quot; Profilen mit nutzerbezogenen Informationen&quot; , bzw. kurz
            &quot; Profilen&quot; umfasst jede Art der automatisierten
            Verarbeitung personenbezogener Daten, die darin besteht, dass diese
            personenbezogenen Daten verwendet werden, um bestimmte persönliche
            Aspekte, die sich auf eine natürliche Person beziehen (je nach Art
            der Profilbildung können dazu unterschiedliche Informationen
            betreffend die Demographie, Verhalten und Interessen, wie z. B. die
            Interaktion mit Webseiten und deren Inhalten, etc.) zu analysieren,
            zu bewerten oder, um sie vorherzusagen (z. B. die Interessen an
            bestimmten Inhalten oder Produkten, das Klickverhalten auf einer
            Webseite oder den Aufenthaltsort). Zu Zwecken des Profilings werden
            häufig Cookies und Web-Beacons eingesetzt.
            <br />
            Reichweitenmessung: Die Reichweitenmessung (auch als Web Analytics
            bezeichnet) dient der Auswertung der Besucherströme eines
            Onlineangebotes und kann das Verhalten oder Interessen der Besucher
            an bestimmten Informationen, wie z. B. Inhalten von Webseiten,
            umfassen. Mit Hilfe der Reichweitenanalyse können Betreiber von
            Onlineangeboten z. B. erkennen, zu welcher Zeit Nutzer ihre
            Webseiten besuchen und für welche Inhalte sie sich interessieren.
            Dadurch können sie z. B. die Inhalte der Webseiten besser an die
            Bedürfnisse ihrer Besucher anpassen. Zu Zwecken der
            Reichweitenanalyse werden häufig pseudonyme Cookies und Web-Beacons
            eingesetzt, um wiederkehrende Besucher zu erkennen und so genauere
            Analysen zur Nutzung eines Onlineangebotes zu erhalten.
            <br />
            Verantwortlicher: Als &quot; Verantwortlicher&quot; wird die
            natürliche oder juristische Person, Behörde, Einrichtung oder andere
            Stelle, die allein oder gemeinsam mit anderen über die Zwecke und
            Mittel der Verarbeitung von personenbezogenen Daten entscheidet,
            bezeichnet.
            <br />
            Verarbeitung: &quot; Verarbeitung&quot; ist jeder mit oder ohne
            Hilfe automatisierter Verfahren ausgeführte Vorgang oder jede solche
            Vorgangsreihe im Zusammenhang mit personenbezogenen Daten. Der
            Begriff reicht weit und umfasst praktisch jeden Umgang mit Daten,
            sei es das Erheben, das Auswerten, das Speichern, das Übermitteln
            oder das Löschen.
            <br />
            Erstellt mit kostenlosem Datenschutz-Generator.de von Dr. Thomas
            Schwenke
          </div>
          <h1 className="text-2xl font-semibold">Zusatzinformation Links</h1>
          <div className="text-center">
            waslaeuft.in stellt Links zu Webseiten anderer Unternehmen zur
            Verfügung, um den Besuchern bestimmte Informationen zur Verfügung zu
            stellen. Ein Link stellt keine Billigung von Inhalten, Standpunkten,
            Richtlinien, Produkten oder Dienstleistungen dieser Website dar.
            Sobald Sie auf eine andere Website verweisen, die nicht von
            waslaeuft.in betrieben wird, unterliegen Sie den Bedingungen dieser
            Website, einschließlich, aber nicht beschränkt auf deren
            Datenschutzerklärung.
          </div>
          <h1 className="text-2xl font-semibold">
            Zusatzinformation Projekt & Urheberrecht
          </h1>
          <div className="text-center">
            Ich betreibe waslaeuft.in als Open Source Projekt. Das bedeutet, ich
            verdiene kein Geld mit den Daten und entwickle dieses Projekt rein
            in meiner Freizeit und aus meiner Liebe zum Kino.
            <br />
            Daher liegen die Rechte der Daten, die sie auf dieser Website finden
            (z.B. der Name von Filmen, die von Filmen genutzten Technologien,
            die Namen von Kinosälen etc.) bei den jeweiligen Urhebern der
            jeweiligen Filme, Technologien, Kinosälen etc. und nicht bei
            waslaeuft.in.
            <br />
            waslaeuft.in nutzt nur Daten, die auch einfach durch aufrufen der
            jeweiligen Kinowebsite verfübar sind und bündelt diese nur auf
            dieser Website um eine einfache Übersicht zu haben.
            <br />
            waslaeuft.in übernimmt keinerlei Haftung für die Inhalte der
            jeweiligen Kinowebsites oder für die Verwendung der Daten auf dieser
            Website.
            <br />
            Falls Sie als Kino-Betreiber nicht wollen, dass waslaeuft.in Daten
            von Ihnen anzeigt, melden Sie sich bitte über die oben genannte
            E-Mail Adresse.
            <br />
            Ansonsten: Vielen Dank für jedes Kino, das regelmäßig Filme zeigt!
          </div>
        </>
      )}
      <h1 id="impressum" className="text-2xl font-semibold">
        {english ? "Legal notice" : "Impressum"}
      </h1>
      <div className="text-center">
        <p>
          Niklas Arnitz
          <br />
          Postfach 1173
          <br />
          76448 Durmersheim
          <br />
          E-Mail-Adresse: niklas(EMAIL-SYMBOL)arnitz(DOT)email
        </p>
      </div>
      <section className="text-center text-sm">
        <h2 className="font-semibold">
          {english ? "Italian cinema locations" : "Kinostandorte in Italien"}
        </h2>
        <p lang="it">
          Fonte:{" "}
          <a className="underline" href="https://www.oraricinema.com/open-data">
            OrariCinema (oraricinema.com)
          </a>
          , dati ©{" "}
          <a
            className="underline"
            href="https://www.openstreetmap.org/copyright"
          >
            OpenStreetMap contributors
          </a>
          ,{" "}
          <a
            className="underline"
            href="https://opendatacommons.org/licenses/odbl/1-0/"
          >
            ODbL
          </a>
        </p>
        <a className="underline" href="/italy-cinemas.json" download>
          {english
            ? "Download the adapted directory (JSON)"
            : "Bearbeitetes Verzeichnis herunterladen (JSON)"}
        </a>
      </section>
    </div>
  );
}
