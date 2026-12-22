# Changelog

## Não lançado

### Protocolo v2 (quebra compatibilidade — deploy junto com o front)
- Eventos novos com ack `{ ok, data } | { ok: false, code }`: `room:create`, `room:join`, `room:leave`, `room:kick`, `game:start`, `game:assign`, `round:end`, `round:new` (ver `docs/protocolo-socket.md`).
- Identidade por `sessionToken` secreto no handshake (`auth`); `rejoin-room` por `playerId` removido.
- `room:snapshot` personalizado e versionado substitui `room-updated`, `game-started`, `round-ended` etc.; o jogador nunca recebe o próprio personagem antes do fim da rodada.

### Reconexão
- Queda não remove mais o jogador nem encerra a rodada; o token vale enquanto a sala existir.
- Segunda aba assume a sessão (`session:replaced` na antiga).
- Dono offline por `HOST_TRANSFER_MS` passa o comando ao conectado mais antigo.
- Sala sem ninguém conectado por `EMPTY_ROOM_TTL_MS` é destruída.
- Saída/remoção durante a atribuição refaz o pareamento em vez de encerrar a rodada.
- Dono pode remover jogadores (`room:kick`) e encerrar a rodada durante a atribuição.
- Nomes repetidos na mesma sala são recusados.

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
