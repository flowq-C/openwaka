---
id: channel-lark
title: Waka no Lark e Feishu
summary: Conecte um app personalizado do Lark ou Feishu da equipe em Aplicativos de chat, vincule cada membro com um código único e converse em mensagens diretas e grupos internos.
source: 373c9f3a44ee
---

## O que faz

Um administrador da equipe conecta o app personalizado do Lark (Internacional) ou Feishu (China) na página Aplicativos de chat informando App ID, App Secret, Encrypt Key e Verification Token. Depois de conectado, cada membro vincula sua conta Lark com um código único e pode conversar com a Waka em mensagens diretas ou mencionando o bot em grupos internos da equipe.

A Waka responde em cartões Markdown, oferece cartões interativos de aprovação, escolha e login de conectores, envia e recebe arquivos e imagens de até 25 MB e entrega tarefas agendadas na conversa vinculada do Lark.

## Disponibilidade e pré-requisitos

- Um administrador da equipe precisa configurar um app personalizado do Lark ou Feishu com recurso de bot ativado, webhooks HTTP e criptografia habilitada.
- Cada equipe conecta um único app Lark ou Feishu, e cada app só pode pertencer a uma equipe.
- Cada membro precisa ter o e-mail verificado na Waka e vincular a conta Lark usando um código único gerado na página Aplicativos de chat.

## Como usar

1. Em Aplicativos de chat, o administrador clica em Configurar Lark, escolhe Lark (Internacional) ou Feishu (China), preenche as credenciais e salva. A Waka valida o bot na hora e exibe a URL de webhook da equipe.
2. No console de desenvolvedor do Lark ou Feishu, cole essa URL em Event Subscriptions (assinando eventos de recebimento de mensagens) e em Card Callbacks no modo HTTP com criptografia ativada.
3. Cada membro clica em Vincular conta para gerar um código único válido por 10 minutos e envia esse código em mensagem direta para o bot.
4. Após o vínculo, envie mensagens diretas para tarefas pessoais ou mencione o bot em grupos internos para trabalho em equipe.

## Limites

- Grupos externos (com pessoas de fora da organização) não podem acessar conectores, memória, arquivos ou tarefas agendadas da equipe.
- Apenas o membro que iniciou a solicitação pode aprovar ou cancelar cartões de aprovação ou escolha. Respostas digitadas (como sim ou cancelar) também resolvem uma única aprovação aberta.
- Códigos únicos de vínculo devem ser enviados em mensagem direta ao bot, nunca em grupos. Desvincular um membro ou desconectar o app interrompe as respostas imediatamente.
- Arquivos e imagens enviados ou recebidos têm limite de 25 MB cada.

## Equívocos comuns

- "Qualquer pessoa do workspace Lark pode usar a Waka sem vincular." Cada membro vincula sua conta uma vez com um código único para manter permissões, conectores pessoais e arquivos privados vinculados à pessoa certa.
- "O Lark exige um servidor relay sempre ligado." A OpenWaka usa webhooks HTTP criptografados diretamente, sem processo relay extra.
