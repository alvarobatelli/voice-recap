# voice-recap

![voice-recap: seu agente de código conta em voz alta o que acabou de fazer](docs/banner.jpg)

[English](README.md)

<a href="https://www.claudeai.directory/launches/voice-recap" target="_blank" rel="noopener"><img src="https://www.claudeai.directory/badge/voice-recap" alt="voice-recap - Listed on Claude AI Directory" width="220" height="54" /></a>

**Seu agente de código te avisa em voz alta quando termina. Vá tomar um café.**

Tarefa longa prende você na frente da tela. Você confere o terminal a cada poucos minutos, ou sai de perto e volta para descobrir que ele parou faz tempo, esperando você.

Com o voice-recap você escuta de longe: se deu certo, o que mudou e qual é o próximo passo.

> "Concluído. O erro do login foi corrigido e os testes passam. Não mexi na página de cadastro. Próximo passo: revisar a mudança e juntar ao código principal."

## Como funciona

1. **Instale** no Claude Code (duas linhas, logo abaixo).
2. **Passe uma tarefa longa** para o seu agente e saia de perto.
3. **Escute.** Quando uma tarefa passa de 2 minutos, o agente fala um resumo curto assim que termina. Tarefa curta fica em silêncio.

Prefere que ele não fale sozinho? Diga "para de falar sozinho". Quer de volta? Diga "liga o automático".

Ele usa a voz do seu próprio computador: grátis, sem conta, sem configurar nada. Quer uma voz natural que continua grátis? Use o **Kokoro**, uma voz que roda no seu próprio computador (veja "Voz natural grátis: Kokoro" mais abaixo). Vozes online, com chave, são opcionais.

No Codex, no Gemini CLI e em outros agentes ele fala quando você pede ("me fala o resumo"). Falar sozinho depois de tarefas longas exige o plugin do Claude Code.

## Instalar

Você precisa do [Node.js](https://nodejs.org) 18 ou mais novo (um programa gratuito, instalado uma vez só). Depois digite estas duas linhas no chat do Claude Code, uma de cada vez, apertando Enter depois de cada uma (elas são para o próprio chat, não para uma janela de terminal):

```
/plugin marketplace add alvarobatelli/voice-recap
/plugin install voice-recap@voice-recap
```

Quando ele avisar que instalou, feche o Claude Code e abra de novo (reinicie). Pronto.

Usa outro agente de código (Codex, Gemini CLI e outros)? Num terminal, rode `npx skills add alvarobatelli/voice-recap -g` (esse instalador pede Node.js 22.20 ou mais novo). Outras formas de instalar estão em "Para quem é técnico", no fim.

## Como usar

É só conversar com o seu agente. Diga coisas como:

| Você diz | O que acontece |
|---|---|
| "Para de falar sozinho." | Desliga o resumo automático. Daí em diante ele só fala quando você pede. |
| "Liga o automático." | Liga de novo. |
| "Fala também em apps como o Orca." / "Para de falar no Orca." | O Orca já vem ligado. Isso liga ou desliga o resumo automático nos apps desse tipo (veja "Resumo automático" abaixo). |
| "Só depois de tarefas de mais de 10 minutos." | Muda o tempo (de fábrica são 2 minutos). |
| "Me fala o resumo." / "Me dá um resumo em áudio." | Ele fala um resumo curto do que fez, a qualquer hora, começando pelo resultado. |
| "Me dá um resumo em áudio de ontem." / "Me fala o resumo da semana passada." | Ele fala um resumo desse período (veja "Resumo de ontem ou da semana passada" abaixo). |
| "Quero a voz do MiniMax." | Ele guia você para colocar a sua chave (passos abaixo) e passa a usar essa voz. |
| "Quais vozes em português existem?" | Ele lista algumas e você escolhe uma. |
| "Fala um pouco mais rápido." | Muda a velocidade. |
| "Para." | Cala o áudio que está tocando. |
| "Fala o resumo de novo." | Toca de novo o último áudio, sem gastar outra síntese. |
| "Volta para a voz normal." | Volta para a voz do seu computador. |

## Resumo de ontem ou da semana passada (experimental)

Peça áudio sobre um período que passou: "me dá um resumo em áudio de ontem", "me fala o resumo da semana passada", "resumo dos últimos 7 dias". O seu agente olha o que você fez com ele nesse período e as mudanças salvas no projeto (git), e conta em voz alta. Ele sempre começa dizendo de quais dias está falando.

- A parte sobre as suas conversas só funciona no **Claude Code**. Em outro agente (Codex, Gemini CLI e outros) você ainda recebe a parte das mudanças salvas, desde que o projeto use git.
- Se nada foi registrado nesse período, ele diz isso; não inventa.
- Uma pergunta por texto, como "o que fizemos ontem?", é respondida por texto. Áudio só vem quando você pede áudio.
- Ele olha só a pasta do projeto em que você está, e o Claude Code guarda o histórico por 30 dias.

## Voz natural grátis: Kokoro (recomendado)

A voz do seu computador funciona, mas pode soar robótica. O Kokoro é o jeito grátis de ter uma voz natural: um modelo de voz aberto (licença Apache) que roda no seu próprio computador.

- **Grátis de verdade:** sem conta, sem chave, sem limite por mês.
- **Privado:** o texto nunca sai do seu computador, e funciona offline (sem internet).
- **Natural, em 9 idiomas:** inglês (EUA e Reino Unido), espanhol, francês, italiano, português (Brasil), hindi, japonês e chinês. [Ouça exemplos](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/SAMPLES.md).
- **A troca:** ele usa a força do seu computador. Num notebook sem placa de vídeo, um resumo curto leva uns 15 a 20 segundos para ficar pronto.

**Já tem o Kokoro?** Diga ao seu agente: **"usa o meu Kokoro"**. Ele o encontra e toca um teste.

**Ainda não tem?** Escolha um dos dois caminhos abaixo. O seu agente pode fazer esses passos por você: é só pedir "instala o Kokoro para mim".

**Opção A: com Docker (um comando).** Se você tem o [Docker](https://www.docker.com/), este comando sobe o Kokoro como um pequeno servidor no seu computador (use a imagem `-gpu` com `--gpus all` se tiver placa Nvidia):

```bash
docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

Depois diga ao seu agente: **"usa o meu Kokoro"**. Ele procura o servidor sozinho, passa a usá-lo, pergunta qual voz você prefere (por exemplo `pf_dora`, em português) e toca um teste. Funciona do mesmo jeito com qualquer servidor local que siga a API de voz da OpenAI; o endereço padrão é `http://127.0.0.1:8880/v1`.

**Opção B: com Python (sem Docker).**

1. Instale o pacote: `pip install -U kokoro-onnx`
2. Baixe os dois arquivos do modelo (uns 350 MB juntos) para uma mesma pasta: [`kokoro-v1.0.onnx`](https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx) e [`voices-v1.0.bin`](https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin).
3. Salve este adaptador curto como `kokoro_adapter.py` na mesma pasta:

   ```python
   """voice-recap adapter for the kokoro-onnx package.

   Usage: python kokoro_adapter.py <model.onnx> <voices.bin>
   Reads one JSON request per line on stdin, writes a WAV file, answers "ok".
   """
   import json
   import sys
   import wave

   import numpy as np
   from kokoro_onnx import Kokoro

   kokoro = Kokoro(sys.argv[1], sys.argv[2])  # loaded once


   def say(text):
       sys.stdout.write(text + "\n")
       sys.stdout.flush()


   for raw in sys.stdin.buffer:
       try:
           req = json.loads(raw.decode("utf-8"))
           samples, rate = kokoro.create(
               req["text"],
               voice=req.get("voice") or "af_heart",
               speed=float(req.get("speed") or 1.0),
               lang=(req.get("lang") or "en-us").lower(),
           )
           pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
           with wave.open(req["out"], "wb") as wav:
               wav.setnchannels(1)
               wav.setsampwidth(2)
               wav.setframerate(rate)
               wav.writeframes(pcm.tobytes())
           say("ok")
       except Exception as exc:
           say("error: " + str(exc).replace("\n", " ")[:300])
   ```

4. Diga ao seu agente: **"usa o meu Kokoro com o adaptador"**. Ele mostra o comando exato e espera o seu sim antes de gravá-lo no `config.json` (pasta `.voice-recap` dentro da sua pasta de usuário), assim:

   ```json
   {
     "provider": "local-command",
     "local": {
       "command": ["/caminho/para/python", "/caminho/para/kokoro_adapter.py", "/caminho/para/modelo.onnx", "/caminho/para/vozes.bin"]
     }
   }
   ```

Use o caminho completo do próprio `python` (`python.exe` no Windows). Arquivos `.bat` e `.cmd` são recusados no Windows. Depois escolha uma voz, por exemplo "usa a voz pf_dora".

### Outras vozes locais

**Outra voz (Piper, uma ferramenta sua)?** Qualquer programa serve se seguir três regras. O voice-recap o inicia uma vez por fala (um texto longo o inicia uma segunda vez, para o resto) e, para cada trecho do texto, escreve uma linha de JSON na entrada padrão dele: `{"text": "...", "out": "/caminho/arquivo.wav", "voice": "...", "lang": "pt-BR", "speed": 1.0}`. O programa grava um arquivo WAV em `out` e imprime uma linha: `ok` (ou `error: <motivo>`). Quando a entrada fecha, ele termina.

**Servidor com chave.** Se o seu servidor local pede chave, coloque-a em `LOCAL_TTS_API_KEY` (do mesmo jeito das outras chaves: arquivo `keys.env` ou variável de ambiente). A maioria dos servidores locais não pede.

**Textos longos (0.5.1).** Com voz local, um texto longo começa a ser falado quando a primeira parte fica pronta (uns 15 a 45 segundos num notebook sem placa de vídeo), e o resto é gerado enquanto toca. Pode haver uma pausa curta entre as partes quando o computador gera a voz mais devagar do que ela fala, e com um programa (não um servidor) mais alguns segundos depois da primeira parte, porque o programa começa de novo para o resto. Duas falas ao mesmo tempo dividem a mesma voz local, então a segunda pode cair para a voz do computador. Para voltar, diga "volta para a voz do Google" (ou de outro provedor).

## Usar uma voz melhor (colocar uma chave)

Prefere grátis? O Kokoro (acima) dá uma voz natural sem chave nenhuma. A chave é para serviços de voz online.

A "chave" é como uma senha que deixa o voice-recap usar um serviço de voz com a sua conta. O agente faz tudo, menos colar a chave:

1. Diga ao seu agente: "Quero usar o MiniMax" (ou Google, ElevenLabs etc.).
2. Um arquivo pequeno abre sozinho (Bloco de Notas no Windows, TextEdit no Mac).
3. Cole a sua chave logo depois do sinal de `=`.
4. Salve com Ctrl+S (Cmd+S no Mac) e feche o arquivo.
5. Diga ao agente: "pronto". Ele escolhe uma voz e toca um teste.

**Nunca cole a chave no chat.** O histórico do chat fica guardado e vai para o provedor da sua IA. Se acontecer, crie uma chave nova e troque a antiga.

Onde pegar a chave:

- MiniMax: <https://platform.minimax.io/user-center/basic-information/interface-key>
- Google: <https://console.cloud.google.com/apis/credentials> (crie uma chave de API e ative a API Cloud Text-to-Speech)
- Gemini: <https://aistudio.google.com/apikey>
- ElevenLabs: <https://elevenlabs.io/app/api/api-keys>
- Mistral: <https://console.mistral.ai/api-keys>
- xAI: <https://console.x.ai/team/default/api-keys>

Se um serviço falhar (sem crédito, sem internet, chave errada), o voice-recap fala com a voz do seu computador e conta o motivo.

## Resumo automático (só no Claude Code)

Já vem ligado. Quando uma tarefa passa de 2 minutos, o agente fala um resumo assim que termina; tarefa mais curta fica de fora. Mude o tempo dizendo "só depois de tarefas de mais de 10 minutos", ou desligue com "para de falar sozinho". Exige a instalação como plugin do Claude Code, acima, e fica em silêncio quando ninguém está olhando (veja "Para quem é técnico").

**Orca e apps parecidos.** Alguns apps, como o Orca, rodam o Claude Code por dentro e o Claude Code avisa o plugin "ninguém está olhando", mesmo com você olhando o chat. Por isso o voice-recap também fala no Orca, e já vem ligado: você não precisa configurar nada. Para desligar, diga "para de falar no Orca" (o seu agente roda `config set apps none`); para ligar de novo, diga "fala também em apps como o Orca" (`config set apps orca`). Atenção: as rotinas que o Orca roda em horários marcados chegam pelo mesmo caminho, então elas também falariam. Para calar uma rotina, defina `VOICE_RECAP_DISABLE=1` no ambiente dela, ou desligue a opção como acima.

Se você usa uma voz paga, cada resumo automático é cobrado como qualquer outro resumo. Veio de uma versão anterior e já mudou alguma configuração? A sua escolha salva continua valendo: diga "liga o automático" para ter o resumo automático.

## Quais vozes existem

| Serviço de voz | Situação | Plano grátis | Observações |
|---|---|---|---|
| voz do computador (padrão) | testada no Windows | grátis, sem chave | A qualidade depende das vozes instaladas no seu computador. |
| Kokoro e outras vozes locais | testado com o Kokoro | grátis de verdade, sem chave | **Voz natural grátis recomendada.** Roda no seu computador, funciona offline, o texto nunca sai dele. Veja "Voz natural grátis: Kokoro". |
| MiniMax | testado | não | Pago, uns US$ 0,03 a 0,05 por resumo. |
| Google (Chirp 3 HD) | testado | grande, uns 2.000 resumos por mês | Exige conta no Google Cloud com faturamento. |
| Gemini | experimental | sim, renova | No plano grátis o Google pode usar o seu texto para melhorar os produtos dele. Aceita dica de estilo. |
| ElevenLabs | experimental | pequeno, uns 20 a 40 resumos por mês | A melhor qualidade de áudio. |
| Mistral | experimental | não | O pago mais barato, menos de US$ 0,01 por resumo. |
| xAI | experimental | não confirmado | Barato. |

Preços e planos grátis mudam: confira a página de cada serviço. **Experimental** quer dizer que foi feito a partir da documentação do serviço e testado sem internet, mas ainda não com uma chave de verdade; se falhar, o voice-recap volta para a voz do seu computador.

**Privacidade.** Com qualquer serviço que não seja a voz do seu computador ou uma voz local, o texto do resumo é enviado a esse serviço. A skill manda o agente deixar de fora nomes, e-mails, números de documento e segredos. Cada resumo também fica salvo como arquivo de áudio no seu próprio computador, na pasta `.voice-recap/recaps` dentro da sua pasta de usuário; as últimas 20 gravações são mantidas, então o que o seu agente falou fica no seu disco. Para apagar, apague essa pasta `recaps`. Para guardar menos, diga ao seu agente: "guarde só 1 gravação".

## Se algo não funcionar

- **Não ouço nada no Linux.** Peça ao seu agente para instalar uma voz e um tocador de som (`espeak-ng` e um entre `paplay`, `aplay` ou `ffplay`).
- **"node: command not found".** Instale o Node.js 18 ou mais novo, em nodejs.org.
- **Um serviço de voz falha.** Diga ao agente: "confira o meu serviço de voz". Enquanto isso você ouve a voz do computador.
- **Sem voz na minha língua.** No Windows, adicione uma em Configurações, Hora e idioma, Fala (Gerenciar vozes). Essas vozes mais novas só são usadas se o PowerShell 7 estiver instalado (grátis, <https://aka.ms/powershell>); o voice-recap usa ele sozinho quando está lá.

## Para quem é técnico

**Instalar por um terminal.** Os mesmos dois passos do chat, um comando por linha (rode um depois do outro):

```bash
claude plugin marketplace add alvarobatelli/voice-recap
claude plugin install voice-recap@voice-recap
```

Depois abra uma nova sessão do Claude Code (ou rode `/reload-plugins` numa já aberta).

**Outras formas de instalar.** `npx skills add alvarobatelli/voice-recap` (sem o `-g`, instala só no projeto atual; o instalador `skills` pede Node 22.20 ou mais novo, o voice-recap em si roda no Node 18). Ou copie à mão a pasta `skills/voice-recap` para a pasta de skills do seu agente. Só o plugin do Claude Code traz o modo automático, porque ele depende dos ganchos (hooks) do plugin: um gancho `UserPromptSubmit`, assíncrono, anota a hora em que o seu pedido começou, e um gancho `Stop` pede o resumo ao agente uma única vez.

**Chaves como variáveis de ambiente.** No lugar do arquivo `keys.env`, dá para definir `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `MINIMAX_API_KEY`, `GOOGLE_API_KEY` (ou `GOOGLE_APPLICATION_CREDENTIALS`, o caminho de um arquivo JSON de conta de serviço), `MISTRAL_API_KEY` ou `XAI_API_KEY`. O arquivo vence: a variável só vale quando o `keys.env` não tem valor para aquele serviço (no Google, nenhum valor para os dois nomes). O `config show` diz de onde vem cada chave: "configured (key file)" ou "configured (environment)". O arquivo fica em `~/.voice-recap/keys.env` (no Mac e no Linux o voice-recap deixa a pasta privada, modo 700, e o arquivo em modo 600). Dá para colar a chave logo depois do `=` ou sozinha na linha de baixo de um `NOME=` vazio; uma ` # anotação` depois da chave, na mesma linha, é ignorada.

**Modo automático e execuções sem ninguém olhando.** O gancho `Stop` também pediria o resumo no `claude -p` e em outras execuções em que ninguém está acompanhando. O voice-recap pula essas: não faz nada quando o Claude Code define `CLAUDE_CODE_SESSION_ATTENDED=0` (observado no Claude Code 2.1.337; essa variável não está na documentação oficial, e o `stdin.isTTY` não distingue os casos, porque não é um terminal em nenhum gancho). O jeito garantido para scripts: defina `VOICE_RECAP_DISABLE=1` e os dois ganchos saem calados, não importa o que o Claude Code faça. O modo automático vem ligado, então defina essa variável em todo script que roda `claude -p` com o plugin instalado. Uma exceção, para apps que rodam o Claude Code pelo SDK com uma pessoa olhando o chat (o Orca roda com `CLAUDE_CODE_ENTRYPOINT=orca`, visto nos arquivos de sessão dele, e mesmo assim recebe `CLAUDE_CODE_SESSION_ATTENDED=0`): quando essa variável é `0`, os ganchos ainda funcionam se o entrypoint (em minúsculas) estiver na configuração `apps`, que vem como `["orca"]`. `VOICE_RECAP_DISABLE=1` sempre vence. A configuração só é lida quando a variável é `0`, e um arquivo de configurações ilegível nunca quebra um gancho.

**Codex.** Na sandbox padrão o Codex mantém as escritas dentro do projeto e não tem rede, então a primeira execução pode pedir aprovação para escrever em `~/.voice-recap` e as vozes online não conseguem conectar (a voz do computador não precisa de nenhum dos dois). Aprove a escrita, ou aponte `VOICE_RECAP_HOME` para uma pasta dentro do projeto, e, para as vozes online, ligue a rede no `~/.codex/config.toml`: `[sandbox_workspace_write]` com `network_access = true` (veja "Agent approvals and security", na documentação do Codex).

**Vozes no Windows.** O Windows PowerShell 5.1 (o que vem com o Windows) só enxerga as vozes mais antigas, "Desktop"; o PowerShell 7 (`pwsh`) enxerga também as mais novas, de Configurações > Hora e idioma > Fala. O voice-recap usa o `pwsh` quando o encontra e cai para o `powershell`. Uma voz nova salva não funciona sem o `pwsh`: o voice-recap então fala com a voz padrão e avisa.

**Comandos.** `node skills/voice-recap/scripts/voice-recap.mjs <comando>`:

| Comando | O que faz |
|---|---|
| `speak [--lang xx] [--provider p] [--voice v]` | lê o texto da entrada padrão e fala; `--provider` e `--voice` valem só para este resumo |
| `voices [--provider p] [--lang xx]` | lista as vozes |
| `config show` / `config set <campo> <valor>` | mostra ou muda a configuração (a chave aparece só como configured ou missing) |
| `key <provedor> [--lang xx]` | abre o `keys.env` no seu editor |
| `test [--provider p] [--lang xx]` | fala uma frase de teste |
| `stop` | para o áudio |
| `history --from AAAA-MM-DD --to AAAA-MM-DD [--cwd pasta] [--lang xx]` | imprime um resumo-base de um período para o agente transformar em resumo falado (experimental) |

Opção desconhecida é recusada com uma mensagem, nunca ignorada.

**Resumo de um período (experimental).** O `history` imprime um texto simples: os pedidos reais da pessoa (primeiros 300 caracteres) com a última resposta de cada rodada, agrupados por dia local, e depois os commits do git da mesma pasta (até 50, `git log` com lista de argumentos, sem shell). As duas datas são dias locais, inclusivos; o comando nunca interpreta palavras como "ontem", o agente as converte em datas (`SKILL.md`). A parte do Claude Code lê `$CLAUDE_CONFIG_DIR/projects` ou `~/.claude/projects` (`VOICE_RECAP_HISTORY_DIR` aponta para outra pasta de projetos, usada pelos testes), escolhe as pastas do diretório de trabalho e de suas subpastas, lê cada transcrição linha a linha e nunca imprime uma linha crua: transcrições de subagentes, chamadas e resultados de ferramentas, lembretes injetados e entradas que não são da pessoa são descartados, e trechos com cara de chave e endereços de e-mail viram `***`. A saída é limitada a cerca de 40 KB; períodos longos ganham linhas mais curtas, depois ficam sem respostas, depois com menos pedidos, e o resumo-base avisa. O formato das sessões é interno do Claude Code e pode mudar em qualquer versão: se não for reconhecido, o resumo-base avisa e usa só o git (detalhes em [docs/history-format.md](docs/history-format.md)). Ler um arquivo de sessão muito grande leva alguns segundos.

**Configuração** (`~/.voice-recap/config.json`; defina `VOICE_RECAP_HOME` para usar outra pasta):

| Campo | Padrão | O que é |
|---|---|---|
| `mode` | `auto` | `auto` (fala sozinho depois de tarefas longas, só no plugin do Claude Code) ou `on-request` (sob pedido) |
| `auto_after_minutes` | `2` | no modo `auto`, fala quando a tarefa levou pelo menos esses minutos (0 a 1440) |
| `apps` | `["orca"]` | apps em que o resumo automático fala mesmo com o Claude Code dizendo que ninguém está olhando (nomes como em `CLAUDE_CODE_ENTRYPOINT`, em minúsculas, até 10); `config set apps none` desliga |
| `provider` | `system` | `system`, `gemini`, `elevenlabs`, `minimax`, `google`, `mistral`, `xai` |
| `voices` | `{}` | uma voz por provedor e por língua, por exemplo `voices.elevenlabs.pt-BR` |
| `language` | `auto` | `auto` segue a conversa; ou um código como `pt-BR` |
| `speed` | `1.0` | de 0,5 a 2,0; cada provedor limita à faixa dele |
| `style` | vazio | texto livre, usado só por provedores que aceitam |
| `keep_audio` | `20` | quantas gravações recentes ficam em `recaps/` |

**Detalhes não confirmados.** O id de voz do Gemini e a faixa de velocidade da ElevenLabs (0,7 a 1,2 é suposição) não foram conferidos com uma chave real.

**Testes e CI.** `node --test` (nada para instalar, sem rede). O GitHub Actions roda no Windows e no Linux com Node 18, 20, 22 e 24 a cada push e pull request. A checagem no macOS (Node 22) roda só quando iniciada à mão. O Node 18 imprime sozinho um aviso de que o "fetch é experimental"; o voice-recap silencia só essa linha.

## Funciona muito bem com o tell-me-out-loud

O [tell-me-out-loud](https://github.com/alvarobatelli/tell-me-out-loud) é o projeto irmão: peça ao seu agente para ler qualquer coisa em voz alta, como um boletim de notícias com a fonte e a data de cada uma, o resultado de uma pesquisa ou uma resposta longa. Os dois usam as mesmas configurações de voz, então se você configurou um, o outro já está pronto.

## Apoie

O voice-recap é grátis e sempre vai ser. Se ele te deu uma pausa para o café, você pode me pagar um café:

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=000)](https://buymeacoffee.com/alvarobatelli)

## Licença

MIT. Veja [LICENSE](LICENSE).
