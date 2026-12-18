# Whale Connect — Protocolo (rascunho)

Monitoramento do PC pelo celular Android, na rede local, com comandos opcionais (seção 10).
Fonte de verdade do protocolo: este arquivo. Alterações exigem subir `proto`.

## 1. Visão geral

```
Celular  ──HTTPS (TLS 1.3, certificado próprio fixado)──►  Whale Rocket (módulo Connect)
         ◄─────── WebSocket /v1/stream (JSON) ───────────
```

- O servidor só roda quando o usuário ativa "WR Connect" no app; o botão desliga na hora.
- Escuta apenas em interfaces de rede **privada**; regra de firewall criada só para o perfil Privado.
- Porta padrão: `47653` (configurável). Anúncio mDNS: `_whaleconnect._tcp` com `proto=1` e nome do PC.
- Sem nenhum dado sensível: nada de cofre, senhas, arquivos ou capturas. Só números de desempenho.

## 2. Certificado e confiança

- Na primeira ativação o PC gera um certificado TLS autoassinado (ECDSA P-256, 10 anos) e guarda a chave privada protegida por DPAPI.
- O celular **não** confia em autoridades públicas para este servidor: ele fixa a impressão digital SHA-256 (`fp`) recebida no QR.

## 3. Pareamento (uma vez por celular)

O PC mostra um QR com a URL:

```
whaleconnect://pair?v=1&h=<ip1,ip2>&p=<porta>&fp=<sha256 hex>&c=<código 8 chars Crockford>&n=<nome do PC>
```

- O código `c` é de uso único, vale 120 s e tem no máximo 5 tentativas (igual à ponte do cofre).
- Fluxo: o celular abre `wss://<ip>:<porta>/v1/stream`, confere `fp` e envia como **primeira mensagem**:

```json
{ "t":"pair", "code":"ABCD2345", "name":"Pixel 8 da Ana" }
```

- O PC mostra "Aprovar este celular?". Só após o **Sim** responde (e fecha) com `{ "t":"paired", "id":"<hex>", "key":"<base64 32 bytes>", "pcName":"…", "proto":1 }`. Se negar: `{ "t":"error", "e":"denied" }` e nada fica pareado.
- Erros: `no_pairing_open`, `bad_code`, `too_many`, `denied`, `bad_request`.
- `key` é a chave compartilhada daquele aparelho. No PC fica protegida por DPAPI; no Android, no Keystore.
- Revogar no PC apaga a chave e derruba as conexões abertas.

## 4. Sessão (a cada conexão)

`wss://…/v1/stream`. Autenticação mútua por HMAC-SHA256 com `key`:

1. Celular → `{ "t":"hello", "id":"<id>", "cn":"<nonce 16B b64>" }`
2. PC → `{ "t":"hello_ok", "sn":"<nonce 16B b64>", "mac":"<HMAC(key,'S|'+cn+'|'+sn)>" }`
3. Celular confere `mac`; responde `{ "t":"auth", "mac":"<HMAC(key,'A|'+sn+'|'+cn)>" }`
4. PC confere e responde `{ "t":"ready", "interval":2000, "proto":2, "perm":"read|basic|full", "caps":["volume","media","lock"] }` (seção 10).

Falhas: ≥10 em 60 s por origem bloqueiam por 5 min. Quadros maiores que 64 KB fecham a conexão.

## 5. Mensagens do PC → celular

`snapshot` a cada `interval` ms (1000–5000; padrão 2000) **somente** enquanto há celular autenticado:

```json
{
  "t": "snapshot", "seq": 123, "ts": 1764700000000,
  "host": { "name": "PC-DO-LUCAS", "os": "Windows 11", "uptime": 12345, "mac": "AA:BB:CC:01:02:0F" },
  "cpu": { "usage": 12.3, "clockMhz": 4200, "tempC": 55.0, "cores": 16 },
  "gpu": { "name": "…", "usage": 30, "vramUsedMb": 2048, "vramTotalMb": 8192, "tempC": 60.0, "clockMhz": 1800 },
  "ram": { "usage": 41, "usedBytes": 0, "totalBytes": 0 },
  "disks": [ { "mount": "C:", "usage": 60, "freeBytes": 0, "tempC": 38.0 } ],
  "net": { "rx": 0, "tx": 0 },
  "gaming": null,
  "processes": [ { "name": "chrome.exe", "cpu": 3.2, "memBytes": 123456789 } ],
  "score": 92,
  "theme": "dark",
  "battery": null
}
```

Campos indisponíveis vêm como `null` (o app mostra "—"). Também:

- `{ "t":"alert", "kind":"temp_high|cpu_high|ram_high|game_end|shutdown", "msg":"…", "ts":… }`
- `{ "t":"bye", "reason":"revoked|disabled|shutdown" }`

Notas:
- `disks[].tempC` segue a ordem dos sensores de disco do app.
- `processes`: até 5 processos que mais pesam (só nome, CPU % e memória; nunca PID, caminho ou linha de comando).
- `score`: último WR Score calculado pela tela WR Sonar do PC (`null` até ela calcular uma vez na sessão).
- `theme`: id do tema atual do app do PC (`dark`, `professional`, `carbon`, `emerald`, `light`, `purple`, `ocean`, `futuristic`, `sunset`, `aurora`). Só para o celular "seguir o tema do PC"; o celular nunca muda o tema do PC. Id desconhecido é ignorado pelo celular (usa o padrão).
- `gaming` é `null` sem jogo em andamento. Com sessão do WR Gaming ativa:
  `{ "game":"…", "startedAt":<ms>, "fps":144, "avgFps":140, "low1":100, "frametimeMs":6.9, "frametimes":[…últimos 60…], "peakCpuTempC":80, "peakGpuTempC":70, "ramFreedMb":512 }`.

## 6. Celular → PC

- `{ "t":"set_interval", "ms":2000 }`
- `{ "t":"ping" }` → `{ "t":"pong" }`
- `{ "t":"get_hardware" }` → `{ "t":"hardware", "data":{ cpu, gpus, ram, board, os, disks, monitors } }` (ficha do PC; cache de 10 min no PC; sem números de série, MAC ou identificadores).
- `{ "t":"get_network" }` → `{ "t":"network", "data":{ connected, type, networkName, linkMbps, wifiSignal, wifiBand, pings:[{ label, avgMs, jitterMs, lossPercent, online }] } }` (cache de 20 s; sem IP, DNS, IP público nem localização).
- `{ "t":"cmd", … }` (seção 10). Qualquer outra mensagem fecha a conexão.

## 7. Limites e privacidade

- Máximo de 4 celulares pareados e 4 conexões simultâneas.
- Nenhum dado é gravado em log; chaves e códigos nunca aparecem em eventos nem erros.
- Versão incompatível: o PC responde `{ "t":"error", "e":"proto" }` e fecha.

## 8. Fora da v1

Acesso de fora de casa (relé com criptografia ponta a ponta) e notificações push (FCM).

## 9. Wake-on-LAN (celular liga o PC)

- `host.mac` (opcional): MAC da placa de rede física com endereço da rede local (adaptadores virtuais, VPN e VM são ignorados). O celular guarda o valor.
- Com o PC desligado o servidor não existe: o celular manda o **pacote mágico** (UDP, portas 9 e 7, difusão `255.255.255.255` e `x.y.z.255`) direto pela rede. Não passa pelo protocolo.
- Só funciona se o PC aceita ser ligado pela rede (Wake-on-LAN ativo na BIOS e na placa de rede; costuma exigir cabo, e Wi-Fi só em alguns notebooks).

## 10. Comandos (proto 2)

O QR e o `paired` continuam em `v=1`/`proto:1`; só o `ready` anuncia `proto:2`. Quem ignora os campos novos segue em leitura.

- Níveis por celular, escolhidos **no PC** (padrão `read`): `read`, `basic`, `full`. O interruptor "Controle remoto" barra todos.
- `perm` é o nível do celular; `caps` são os grupos liberados agora (vazio = sem botões): `volume`, `media`, `lock`, `gamer`, `power_plan` (básico) e `sleep`, `restart`, `shutdown`, `clean`, `process` (completo). Mudou no PC: chega `{ "t":"perm", "perm":"…", "caps":[…] }`.
- Pedido: `{ "t":"cmd", "id":"<até 64>", "seq":N, "action":"volume.up", "args":"", "mac":"<b64>" }`
  - `mac = HMAC(key, 'K|'+sn+'|'+cn+'|'+seq+'|'+action+'|'+args)`.
  - `args` é **texto** assinado como veio (omitido = vazio): GUID em `power.plan`, PID em `process.kill`.
  - `seq` começa em 1 e só cresce dentro da conexão.
- Resposta: `{ "t":"cmd_res", "id":"…", "status":"ok|denied|needs_approval|pending|cancelled|error", "msg":"…", "secs":30 }` (`secs` só na contagem). `needs_approval` e `pending` não são finais.
- Cancelar o que ainda não começou: `{ "t":"cmd_cancel", "id":"…" }`.
- Ações `basic`: `volume.up|down|mute`, `media.play|next|prev`, `lock`, `gamer.on|off`, `power.plan`.
- Ações `full`: `sleep`, `restart`, `shutdown`, `clean.run`, `process.kill`.
  - `restart`/`shutdown`: aprovação no PC (opção por celular, ligada por padrão) e 30 s com Cancelar.
  - `process.kill`: só PID da última `process_list` desta conexão, não protegido, sempre com aprovação no PC; o PC confere o nome de novo antes de encerrar.
  - `clean.run`: temporários, relatórios de erro e miniaturas; nunca a Lixeira.
- Uma ação perigosa (reiniciar, desligar, encerrar) por vez no PC inteiro. Conexão caída, nível rebaixado ou interruptor desligado cancelam o que esperava.
- Listas: `get_power_plans` → `{ "t":"power_plans", "data":[{ guid, name, active }] }` (básico); `get_processes` → `{ "t":"process_list", "data":[{ pid, name, cpu, memBytes, protected }] }` (completo). Sem permissão, `data` vem vazio.
- Limite por celular: 300 comandos por minuto (só barra disparo automático; não há intervalo mínimo entre toques).
- Assinatura errada: `{ "t":"error", "e":"bad_mac" }`, conta como falha e fecha. Pedido sem os campos: `bad_request` e fecha.
- O PC registra as últimas 100 ações (data, celular, ação, resultado).
