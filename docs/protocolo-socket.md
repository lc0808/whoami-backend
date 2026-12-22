# Protocolo Socket — v2

Fonte da verdade em código: `src/protocol/contract.ts` (tipos, `ErrorCode`, `PROTOCOL_VERSION`) e `src/protocol/schemas.ts` (validação). O front espelha `contract.ts` em `src/protocol/contract.ts`. Mudou um, muda o outro na mesma entrega.

## Handshake

O cliente abre o socket com:

```ts
io(url, { auth: { protocolVersion: 2, sessionToken?: string } });
```

- Sem `sessionToken`: conexão "livre", só pode criar ou entrar numa sala.
- Com `sessionToken` válido: o socket é ligado ao jogador **antes** de qualquer evento e recebe `room:snapshot` imediatamente.
- Recusas (chegam em `connect_error`, com `err.data.code`; o Socket.IO **não** tenta de novo sozinho):
  - `PROTOCOL_MISMATCH` — front desatualizado; recarregar a página.
  - `INVALID_SESSION` — token desconhecido (sala acabou, jogador saiu ou foi removido). Apagar o token e reconectar sem ele.

## Envelope de ack

Todo evento do cliente leva ack:

```ts
type Ack<T> = { ok: true; data: T } | { ok: false; code: ErrorCode };
```

Textos de UI ficam no front, por `ErrorCode`.

## Cliente → servidor

| Evento        | Payload                                       | `data` no sucesso                   | Quem / quando                          |
| ------------- | --------------------------------------------- | ----------------------------------- | -------------------------------------- |
| `room:create` | `{ name, gameMode, presetCategory? }`         | `{ roomId, playerId, sessionToken }` | Socket livre                          |
| `room:join`   | `{ roomId, name }`                            | `{ roomId, playerId, sessionToken }` | Socket livre; sala em `waiting`       |
| `room:leave`  | `{}`                                          | `{}`                                | Jogador; invalida o token              |
| `room:kick`   | `{ playerId }`                                | `{}`                                | Dono                                   |
| `game:start`  | `{}`                                          | `{}`                                | Dono; `waiting`; ≥ 2 jogadores         |
| `game:assign` | `{ character }`                               | `{}`                                | Jogador; `assigning` (alvo definido pelo servidor) |
| `round:end`   | `{}`                                          | `{}`                                | Dono; `assigning` ou `playing`         |
| `round:new`   | `{}`                                          | `{}`                                | Dono; `finished`                       |
| `sys:probe`   | `{}`                                          | `{ serverNow }`                     | Qualquer socket; o front usa ao voltar do segundo plano para detectar socket morto |

## Servidor → cliente

| Evento             | Payload                         | Observação                                                       |
| ------------------ | ------------------------------- | ---------------------------------------------------------------- |
| `room:snapshot`    | `RoomView`                      | Estado completo **daquele** jogador. Substitui o estado local.   |
| `room:notice`      | `{ type, name }`                | Efêmero (toasts). Pode se perder sem prejuízo.                   |
| `session:replaced` | —                               | Outra aba/dispositivo assumiu a sessão; este socket será fechado. |
| `session:ended`    | `{ reason }`                    | `kicked`, `room-closed` ou `left`: apagar o token e ir à Home.   |

## Snapshot

- Enviado a cada mutação, a cada jogador conectado, e logo após todo (re)connect autenticado.
- `stateVersion` só cresce; o cliente descarta snapshot com versão menor que a atual.
- `serverNow` permite calcular offset de relógio.
- Segredos: o próprio `assignedItem` só aparece em `finished`; durante `assigning` nenhum personagem é exposto; `yourTargetId` só para o próprio jogador.

## Conexão e reconexão

- Queda **não** é saída: o jogador fica `isConnected: false` e mantém lugar, personagem e atribuição. O token vale enquanto a sala existir.
- Mesmo token em um segundo socket: o novo assume, o antigo recebe `session:replaced`.
- Dono offline por `HOST_TRANSFER_MS` (padrão 60 s): o dono passa ao jogador conectado há mais tempo.
- Sala sem ninguém conectado por `EMPTY_ROOM_TTL_MS` (padrão 10 min) é destruída e os tokens invalidados.
- Saída (`room:leave`) ou remoção (`room:kick`) durante `assigning`: o pareamento é refeito (quem escrevia para o removido passa a escrever para o alvo dele); com menos de 2 jogadores a rodada termina.
