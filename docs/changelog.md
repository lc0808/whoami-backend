# Changelog

## Não lançado

### Segurança
- `end-round` agora exige ser o dono da sala; `start-new-round` só fora de partida; `start-game` só no lobby.
- Todos os eventos validam argumentos com Zod; payload inválido responde `Invalid payload` (pelo ack, quando houver) em vez de lançar exceção.
- Exceções em handlers e acks ausentes não escapam mais para o Socket.IO (antes podiam derrubar o processo).
- Rate limit por socket (`RATE_LIMIT_MAX_EVENTS` em `RATE_LIMIT_WINDOW_MS`): responde `Too many requests` sem desconectar.
- Limite de salas simultâneas (`MAX_ROOMS`) e de tamanho de payload (`MAX_PAYLOAD_BYTES`).
- Código de sala gerado com `crypto.randomInt` e garantidamente único.
- `sync-room` não devolve mais a sala para quem não é jogador dela; personagem não é mais logado.
- `CORS_ORIGIN` aceita lista separada por vírgula e tem padrão explícito.

### Interno
- `createApp()` separado do bootstrap; testes com Vitest (unit + integração com `socket.io-client`).
