---
id: channel-slack
title: Waka in Slack
summary: Slack verbinden (Team-Admins, Zu Slack hinzufügen) und Waka dort nutzen: Direktnachrichten und @-Erwähnungen, Threads, denen er 7 Tage folgt, seine Vorstellung in Kanälen und wer ihn nutzen kann.
source: e796c2f4cb1c
---

## Was es leistet

Ein Admin verbindet den Workspace mit Zu Slack hinzufügen. Vollwertige Mitglieder können Waka eine Direktnachricht senden, ihn in Kanälen, denen er beigetreten ist, mit @ erwähnen oder in Threads antworten, denen er folgt. Waka liest den Thread als Kontext und führt für jede Person eine eigene Sitzung.

Wird Waka zu einem öffentlichen oder privaten Kanal hinzugefügt, stellt er sich vor und folgt dem Vorstellungs-Thread. Die feste Begrüßung erklärt, wie man Waka erreicht, und erwähnt die Einschränkungen für Gäste. Sie verwendet die Antwortsprache des Teams (standardmäßig Englisch) und kostet kein Guthaben.

## Verfügbarkeit und Voraussetzungen

- Slack muss für Ihre Installation eingerichtet sein (auf openwaka.com ist es das). Andernfalls führt Chat-Apps es als nicht eingerichtet auf.
- Nur Team-Admins können Slack verbinden oder trennen, und sie brauchen in Slack die Berechtigung, Apps zu installieren. Mitglieder sehen den Verbindungsstatus.
- Ein Slack-Workspace wird mit einem Team verbunden und ein Team mit einem Workspace.
- Es gibt keinen Verknüpfungscode. Waka prüft Ihr Slack-Profil: Stimmt die verifizierte E-Mail-Adresse mit einem Konto im Team überein, nutzt Waka dieses Konto. Andernfalls entsteht bei einem vollwertigen Mitglied des Workspaces mit der ersten Direktnachricht oder @-Erwähnung eine Nur-Slack-Mitgliedschaft im Team.
- Die Vorstellungsnachricht setzt voraus, dass die Slack-App benachrichtigt wird, wenn sie einem Kanal beitritt (das Ereignis member_joined_channel). Apps, die über die Slack-App-Einrichtung von Waka erstellt wurden, tun das. Eine ältere App kann es in ihren Slack-App-Einstellungen aktivieren, ohne sie neu zu installieren.
- Die Slack-Agent-Funktionen (das Agent-Badge, Startvorschläge in Direktnachrichten, der Live-Status Arbeitet/Wartet und die native Stopp-Schaltfläche während einer Antwort) setzen voraus, dass in der Slack-App das Agent-Nachrichtenerlebnis von Slack (`agent_view`) und das Ereignis `agent_session_stopped` aktiviert sind. Ältere Slack-Apps ohne diese Einstellungen funktionieren weiterhin mit Direktnachrichten, @-Erwähnungen und verfolgten Threads.

## So verwenden Sie es

1. Verbinden (Admins): Bitten Sie Waka im Web-Chat, Slack zu verbinden (Waka zeigt direkt im Chat eine Verbinden-Schaltfläche), oder öffnen Sie Chat-Apps in der Web-Konsole, wählen Sie unter Team-Chat-Apps Zu Slack hinzufügen und geben Sie Waka in Slack innerhalb von 10 Minuten im selben Browser frei. Die Slack-Karte zeigt dann den verbundenen Workspace. Wer kein Admin ist, kann Waka fragen, wer die Team-Admins sind.
2. Laden Sie Waka in jeden Kanal ein, in dem Personen ihn mit @ erwähnen sollen, zum Beispiel mit /invite @Waka. Direktnachrichten funktionieren auch ohne das.
3. Senden Sie Waka eine Direktnachricht oder erwähnen Sie ihn mit @ in einem Kanal oder Thread. Chat öffnen auf der Slack-Karte springt zu Waka im Workspace. Ist in der Slack-App der Agent-Modus aktiviert, können Sie auch bei den Startvorschlägen in Direktnachrichten beginnen und mit der Stopp-Schaltfläche von Slack Ihre aktive Antwort in einem Thread abbrechen.
4. Thread-Verfolgung: Waka folgt einem Thread, solange er dort in den letzten 7 Tagen etwas gepostet hat (eine Antwort, eine Datei oder ein geplantes Ergebnis). Jeder neue Beitrag von Waka startet die 7 Tage neu, Nachrichten anderer Personen tun das nicht. In einem verfolgten Thread können Sie ohne @-Erwähnung antworten. Waka antwortet, wenn die Antwort für ihn gedacht ist, und bleibt still, wenn Personen miteinander sprechen.
5. Freigaben erscheinen als Slack-Schaltflächen. Geplante Aufgaben, die Sie in Slack erstellen, werden im selben Thread oder in derselben Direktnachricht zugestellt.

Zum Trennen wählt ein Admin auf der Slack-Karte Trennen. Waka verlässt den Workspace und antwortet nicht mehr. Dasselbe passiert, wenn die App innerhalb von Slack entfernt wird. Fügen Sie sie demselben Workspace erneut hinzu, wird die Verbindung aktualisiert.

## Grenzen

- In einer verifizierten Direktnachricht kann Waka Ihre persönlichen Ressourcen und die Ressourcen des Teams nutzen. Verifizierte interne Kanäle und Gruppen-Direktnachrichten können Team-Dateien, Verbindungen, Aufgaben, Docs, MCP-Server und Team-Skills nutzen.
- In Slack Connect, in Räumen mit Gästen oder einem nicht verifizierten Publikum bitten Sie um ein neues Doc oder PDF. Waka kann Ihren Workspace nicht durchsuchen und keine bestehenden Team-Docs exportieren. Prüfen Sie den Entwurf, die Links und die Dateien per Direktnachricht. Wählen Sie innerhalb von 24 Stunden **Hier veröffentlichen**, um jedes neue Doc für alle mit dem Link öffentlich zu machen und alles an den ursprünglichen Thread zu senden. **Ablehnen** löscht den Entwurf und die neuen Docs. Beide Optionen entfernen die Prüfung per Direktnachricht und die Vorschaudateien. Schlägt die Direktnachricht fehl, sehen nur Sie einen Hinweis.
- Ein Workspace, der bereits mit einem anderen Waka-Team verbunden ist, muss dort zuerst getrennt werden. Brechen Sie in Slack ab oder verstreichen die 10 Minuten, wird nichts verbunden. Wählen Sie dann erneut Zu Slack hinzufügen.
- Antworten ohne @-Erwähnung erreichen Waka nur von vollwertigen Mitgliedern des Workspaces, die bereits im Team sind (ein passendes Konto oder eine frühere Direktnachricht oder @-Erwähnung). Bots, neue Absender und Nachrichten auf oberster Ebene ohne Erwähnung werden ohne Hinweis ignoriert.
- Läuft in diesem Thread bereits eine Antwort oder ist eine Freigabe oder Frage offen, wird eine Antwort ohne Erwähnung ignoriert, damit sie diese Anfrage nicht abbricht. Eine @-Erwähnung erreicht Waka weiterhin.
- Nur-Slack-Mitglieder können sich nicht in der Web-Konsole anmelden und haben keine Admin-Rolle. Sie haben kein persönliches Gedächtnis, können aber das Team- und Kanal-Gedächtnis nutzen. Sobald ein verifiziertes Web-Konto mit derselben E-Mail-Adresse im Team ist, nutzt Waka dieses Konto, einschließlich seines persönlichen Gedächtnisses.
- Slack-Gäste können Waka nicht nutzen, es sei denn, ihre verifizierte Slack-E-Mail-Adresse stimmt mit einem Konto im Team überein. Dann nutzen sie dieses Konto. Andere Gäste erhalten auf eine Direktnachricht oder @-Erwähnung eine kurze Antwort (in Kanälen privat) und werden nie Teammitglieder.
- Personen aus einem anderen Workspace, auch in Slack-Connect-Kanälen, können keine Unterhaltung beginnen. Waka teilt ihnen privat mit, dass er nicht antworten kann. In geteilten Kanälen nutzt Waka nur das Gedächtnis dieses Kanals.
- Die Vorstellungsnachricht wird einmal gepostet, und zwar nur, wenn Waka selbst hinzugefügt wird. Andere Personen, die beitreten, Direktnachrichten und Gruppen-Direktnachrichten lösen nichts aus, und ein fehlgeschlagener Beitrag wird nicht erneut versucht.

## Häufige Irrtümer

- „Jedes Mitglied muss Waka zu Slack hinzufügen.“ Nein. Ein Admin verbindet den Workspace für das ganze Team, und es gibt keinen Verknüpfungscode.
- „Waka reagiert auf jede Nachricht im Kanal.“ Nein. Er sieht nur Kanäle, in denen er ist, und antwortet nur auf Direktnachrichten, @-Erwähnungen und Antworten in Threads, denen er folgt.
- „Alle im Thread teilen meine Sitzung.“ Nein. Verlauf und ausstehende Freigaben bleiben bei jeder Person.
- „Wenn ich Slack trenne, werden Nur-Slack-Mitglieder entfernt.“ Nein. Sie bleiben im Team.
- „Keine Vorstellungsnachricht heißt, Waka ist kaputt.“ Nicht unbedingt. Möglicherweise ist die Slack-App nicht so eingerichtet, dass sie beim Kanalbeitritt benachrichtigt wird. Direktnachrichten und @-Erwähnungen funktionieren trotzdem.
