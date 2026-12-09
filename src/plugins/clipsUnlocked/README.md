# ClipsUnlocked (Vencord Plugin)

Plugin minimalista para o Vencord que desbloqueia a função nativa de **Clipes** (e **Auto Clips**) do Discord sem precisar de Nitro.

## O que o plugin faz

- **Desbloqueio de Clipes sem Nitro**: remove a verificação `PremiumTypes.TIER_2` no módulo de elegibilidade (`hasClipsV3Support()`), liberando a aba **Clipes** nas configurações e a gravação local.
- **Auto Clips (`enableAutoClips`)**: força a ativação do experimento `2026-09-autoclips`.
- **Ignorar restrição de plataforma (`ignorePlatformRestriction`)**: libera as checagens de `clips_ignore_platform_requirement` sem precisar do modo desenvolvedor.

## Observação sobre envio (servidor)

A gravação e edição local funcionam sem Nitro, mas o limite de tamanho de arquivo para enviar vídeos no chat continua sendo validado pelo servidor do Discord.

## Como instalar

1. Feche o Discord.
2. Compile e injete o Vencord:
   ```powershell
   cd d:\pluguin\Vencord
   npx -y pnpm build
   npx -y pnpm inject
   ```
3. Ative **ClipsUnlocked** em **Configurações de Usuário > Vencord > Plugins** e reinicie o Discord (`Ctrl + R`).
