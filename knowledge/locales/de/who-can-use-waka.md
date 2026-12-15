---
id: who-can-use-waka
title: Wer Waka nutzen kann
summary: Waka arbeitet nur für Personen in Ihrem Team: wer im Web-Chat, in WhatsApp, Telegram und Slack mit Waka sprechen kann und was bei Gästen, externen Personen und nicht verknüpften Konten passiert.
source: 4be7fa730db7
---

## Was es leistet

Waka arbeitet für die Mitglieder Ihres Teams und für niemanden sonst. Bevor er mit einer Nachricht etwas tut, prüft er, wer sie gesendet hat und zu welchem Team diese Person gehört. Kann er die absendende Person keinem Teammitglied zuordnen, führt er die Anfrage nicht aus. Höchstens sendet er eine kurze Antwort, die erklärt, was zu tun ist.

Jede Anfrage läuft als die Person, die gefragt hat, mit ihrer eigenen Unterhaltung, ihren privaten Dateien und Konten, soweit der Chat das erlaubt, und den gemeinsamen Ressourcen des Teams.

## Verfügbarkeit und Voraussetzungen

Wer mit Waka sprechen kann, nach Chat-App:

- Web-Chat: alle, die in der Konsole angemeldet und Mitglied des Teams sind. Jede Person hat pro Team ihre eigene Unterhaltung.
- WhatsApp: Teammitglieder, die ihr WhatsApp-Konto auf der Seite Chat-Apps verknüpft haben. Eine Nummer, die nicht verknüpft ist, erhält eine Antwort mit einem Link zur Einrichtung, und es läuft keine Anfrage.
- Telegram: Teammitglieder, die ihr Telegram-Konto unter Chat-Apps verknüpft haben. Ein nicht verknüpftes Konto erhält den Hinweis, es zuerst unter Chat-Apps zu verknüpfen.
- Slack: Personen im Slack-Workspace, den Ihr Team-Admin verbunden hat. Stimmt die verifizierte Slack-E-Mail-Adresse einer Person mit einem Konto im Team überein, nutzt sie dieses Konto. Jedes andere vollwertige Mitglied des Workspaces wird mit der ersten Direktnachricht oder @-Erwähnung Nur-Slack-Mitglied des Teams.

WhatsApp und Telegram müssen für Ihre Installation eingerichtet und Slack muss von einem Team-Admin verbunden sein, bevor sie jemand nutzen kann.

## So verwenden Sie es

- Um einem Kollegen Zugriff zu geben, lädt ein Team-Admin ihn per E-Mail ein oder teilt den Einladungslink des Teams auf der Seite Mitglieder. In einem verbundenen Slack-Workspace können vollwertige Mitglieder des Workspaces Waka einfach per Direktnachricht oder @-Erwähnung ansprechen.
- Antwortet Waka, dass Sie Ihr Konto verknüpfen müssen, öffnen Sie Chat-Apps in der Web-Konsole und verknüpfen Sie dort WhatsApp oder Telegram.
- Nutzen Sie nur Slack und möchten Ihr persönliches Gedächtnis und Ihre privaten Konten haben, melden Sie sich in der Konsole mit derselben verifizierten E-Mail-Adresse wie in Ihrem Slack-Profil an und treten Sie dem Team bei. Waka erkennt Sie dann in Slack als dieses Konto.

## Grenzen

- Slack-Gäste (mit einem oder mehreren Kanälen) können Waka nicht nutzen, es sei denn, ihre verifizierte Slack-E-Mail-Adresse stimmt mit einem Konto im Team überein. Dann nutzen sie dieses Konto. Andere Gäste erhalten auf eine Direktnachricht oder @-Erwähnung eine kurze Antwort, in Kanälen privat, dass Slack-Gäste Waka noch nicht nutzen können.
- Personen aus einem anderen Slack-Workspace, auch in Slack-Connect-Kanälen, können keine Anfrage starten. Waka teilt ihnen privat mit, dass er auf ihr Konto nicht antworten kann. Slack-Bots und gelöschte Konten werden ignoriert.
- In einem Slack-Kanal, der mit einer anderen Organisation geteilt wird, oder in einem, den Waka nicht einordnen kann, nutzt Waka nur das Gedächtnis dieses Kanals: kein Team-Gedächtnis und das persönliche Gedächtnis von niemandem.
- Das persönliche Gedächtnis wird nur in Eins-zu-eins-Chats genutzt: Web-Chat, verknüpftes WhatsApp oder Telegram und Slack-Direktnachrichten (für Personen mit vollwertigem Konto). In Kanälen nutzt Waka das Team- und Kanal-Gedächtnis, soweit der Kanal es zulässt.
- KI-Antworten in WhatsApp sind nach Region begrenzt. Standardmäßig erhalten nur Nummern aus der EU, Island, Liechtenstein, Norwegen, Brasilien und der Türkei Antworten. Andere Nummern können sich verknüpfen, erhalten aber den Hinweis „Für diese Nummer nicht verfügbar“. Der Admin der Installation kann die Prüfung abschalten oder ein Team ausnehmen, damit seine verknüpften Mitglieder aus jeder Region chatten können.
- WhatsApp und Telegram sind nur private Chats. Waka nimmt nicht an WhatsApp-Gruppen teil und ignoriert Telegram-Gruppennachrichten.
- Ein WhatsApp- oder Telegram-Konto gehört immer nur einem Teammitglied. Ein Wechsel zu einem anderen Mitglied erfordert eine Bestätigung im verknüpften Chat.

## Häufige Irrtümer

- „Jede Person, die die WhatsApp-Nummer oder den Telegram-Bot findet, kann unsere Waka nutzen.“ Nein. Nicht verknüpfte Konten erhalten eine Einrichtungsanleitung, keine Antworten.
- „Alle in unserem Slack können Waka nutzen.“ Nur vollwertige Mitglieder des verbundenen Workspaces sowie Gäste, deren verifizierte Slack-E-Mail-Adresse mit einem Konto im Team übereinstimmt. Andere Gäste und Personen aus anderen Workspaces werden abgewiesen.
- „Nur-Slack-Mitglieder sind dasselbe wie vollwertige Mitglieder.“ Sie können in Slack chatten und das Team- und Kanal-Gedächtnis nutzen, aber sie können sich nicht in der Konsole anmelden, haben kein persönliches Gedächtnis und können keine Admins sein, bis sie mit einem passenden verifizierten Konto beitreten.
- „Waka beantwortet in einem geteilten Kanal Fragen externer Personen mit dem Wissen unseres Teams.“ Nein. In geteilten Kanälen nutzt er nur das Gedächtnis dieses Kanals, und Personen der anderen Organisation können keine Anfrage starten.
