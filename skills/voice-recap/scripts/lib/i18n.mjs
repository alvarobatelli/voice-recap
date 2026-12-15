// Messages. English by default, Portuguese when the language starts with "pt".
// Written for a person who is not technical: say what happened, then what to say
// to the agent. The raw commands live in SKILL.md, for the agent.

const CMD = "node voice-recap.mjs";

export const MESSAGES = {
  en: {
    empty_text: "There is nothing to say yet. Ask your agent to write a short recap first.",
    too_long: "That recap is too long to read aloud. Ask your agent to make it shorter (under {max} characters, about 80 words).",
    no_key: `I could not use {provider} because there is no key for it yet. Tell your agent: "set up my {provider} key".`,
    auth: `{provider} did not accept your key. Tell your agent: "replace my {provider} key".`,
    quota: `{provider} has no credit or free allowance left. Tell your agent: "go back to the normal voice", or add credit at {provider}.`,
    rate_limit: `{provider} is getting too many requests right now. Wait a minute and try again, or tell your agent: "go back to the normal voice".`,
    google_setup: "{provider} says the voice service is switched off in your Google Cloud project. Turn on the Text-to-Speech API and billing there: https://console.cloud.google.com/apis/library/texttospeech.googleapis.com",
    network: `I could not reach {provider} ({detail}). Check your internet connection, or tell your agent: "go back to the normal voice".`,
    timeout: `{provider} took too long to answer. Try again, or tell your agent: "go back to the normal voice".`,
    bad_response: `{provider} sent back something I could not play ({detail}). Tell your agent: "check my voice service".`,
    fallback_system: "Used the normal voice of your computer instead of {provider}.",
    played: "Spoke {chars} characters with {provider} (voice: {voice}).",
    not_played: "Made a recording of {chars} characters with {provider} (voice: {voice}), but could not play it.",
    config_broken: `Your settings file could not be read, so I used the default settings. Tell your agent: "check my voice-recap settings".`,
    saved_voice_gone: `The voice "{voice}" is not installed on this computer any more, so I used another one. To pick again, tell your agent: "change the voice".`,
    no_player: "I could not find a program to play sound, so nothing was played. The recording is saved at {file}. On Linux, ask your agent to install a sound player (for example: sudo apt install alsa-utils).",
    no_system_voice: "Your computer has no voice installed, so nothing was spoken. On Linux, ask your agent to install espeak-ng (for example: sudo apt install espeak-ng). The text was: {text}",
    key_opened: "I opened a small file for your key ({file}). Paste your key right after {line}, save it (Ctrl+S, or Cmd+S on a Mac), close it, and tell your agent: done. You can get a key at: {url}",
    key_manual: "I could not open the file for you. Open {file} yourself, paste your key right after {line}, save it, and tell your agent: done. You can get a key at: {url}",
    keys_header: "Your voice-recap keys go in this file.\nPaste your key right after the = sign, save the file and close it.\nLines that start with # are notes: they are ignored.\nKeep this file private, it is only for you.",
    keys_get_at: "Where to get your key: {url}",
    keys_google_hint: "Google: paste a simple key after GOOGLE_API_KEY=, or instead paste the full path of your service account file after GOOGLE_APPLICATION_CREDENTIALS= (the path, not the contents).",
    config_saved: "Saved: {field} = {value}.",
    config_invalid: "That setting is not valid: {detail}. Tell your agent what you wanted and it will fix it.",
    bad_option: "I did not understand that request: {detail}. Tell your agent what you wanted and it will fix it.",
    stopped: "Stopped the audio.",
    nothing_playing: "Nothing is playing.",
    voice_auto_picked: `No voice chosen for {lang} yet, so I used {voice}. To pick another one, tell your agent: "change the voice".`,
    voice_lang_missing: "{provider} has no voice for {lang}, so it used its standard voice and the pronunciation may sound off. On Windows, add a {lang} voice in Settings > Time & Language > Speech (Manage voices) and install PowerShell 7 (free, https://aka.ms/powershell), which can use those voices; on Linux ask your agent to install an espeak-ng voice.",
    hook_reason: "This task took {minutes} min. Use the voice-recap skill now: write a spoken recap of at most 80 words, in the language of this conversation, and play it. Start with the outcome: it worked, it failed, or you stopped and need the person to decide something. Then say what you did and what comes next.",
    usage: `Usage: ${CMD} <speak|voices|config|key|test|stop> [options]. Try: ${CMD} config show`,
    voices_more: "... and {count} more. Ask for one language to see fewer.",
    voices_none: "No voices found for {lang}.",
    test_phrase: "This is a voice recap test.",
    unexpected: `Something went wrong ({detail}). Tell your agent: "check voice-recap".`,
  },
  pt: {
    empty_text: "Ainda não há nada para falar. Peça ao seu agente para escrever um resumo curto primeiro.",
    too_long: "Esse resumo é longo demais para ler em voz alta. Peça ao seu agente para encurtar (menos de {max} caracteres, cerca de 80 palavras).",
    no_key: `Não consegui usar o {provider} porque ainda não há uma chave dele. Diga ao seu agente: "configure minha chave do {provider}".`,
    auth: `O {provider} não aceitou a sua chave. Diga ao seu agente: "troque minha chave do {provider}".`,
    quota: `O {provider} está sem crédito ou sem franquia grátis. Diga ao seu agente: "volte para a voz normal", ou coloque crédito no {provider}.`,
    rate_limit: `O {provider} está recebendo pedidos demais agora. Espere um minuto e tente de novo, ou diga ao seu agente: "volte para a voz normal".`,
    google_setup: "O {provider} diz que o serviço de voz está desligado no seu projeto do Google Cloud. Ative a API Text-to-Speech e o faturamento lá: https://console.cloud.google.com/apis/library/texttospeech.googleapis.com",
    network: `Não consegui falar com o {provider} ({detail}). Confira a sua internet ou diga ao seu agente: "volte para a voz normal".`,
    timeout: `O {provider} demorou demais para responder. Tente de novo ou diga ao seu agente: "volte para a voz normal".`,
    bad_response: `O {provider} devolveu algo que não consegui tocar ({detail}). Diga ao seu agente: "confira o meu serviço de voz".`,
    fallback_system: "Usei a voz normal do seu computador no lugar do {provider}.",
    played: "Falei {chars} caracteres com {provider} (voz: {voice}).",
    not_played: "Gravei {chars} caracteres com {provider} (voz: {voice}), mas não consegui tocar.",
    config_broken: `Não consegui ler o seu arquivo de configurações, então usei as configurações padrão. Diga ao seu agente: "confira as configurações do voice-recap".`,
    saved_voice_gone: `A voz "{voice}" não está mais instalada neste computador, então usei outra. Para escolher de novo, diga ao seu agente: "troque a voz".`,
    no_player: "Não achei um programa para tocar som, então nada foi tocado. A gravação está salva em {file}. No Linux, peça ao seu agente para instalar um tocador de som (por exemplo: sudo apt install alsa-utils).",
    no_system_voice: "O seu computador não tem nenhuma voz instalada, então nada foi falado. No Linux, peça ao seu agente para instalar o espeak-ng (por exemplo: sudo apt install espeak-ng). O texto era: {text}",
    key_opened: "Abri um arquivo pequeno para a sua chave ({file}). Cole a chave logo depois de {line}, salve (Ctrl+S, ou Cmd+S no Mac), feche e diga ao seu agente: pronto. Você pega uma chave em: {url}",
    key_manual: "Não consegui abrir o arquivo para você. Abra {file} você mesmo, cole a chave logo depois de {line}, salve e diga ao seu agente: pronto. Você pega uma chave em: {url}",
    keys_header: "As chaves do voice-recap ficam neste arquivo.\nCole sua chave logo depois do sinal de =, salve o arquivo e feche.\nLinhas que começam com # são anotações: são ignoradas.\nMantenha este arquivo em segredo, ele é só seu.",
    keys_get_at: "Onde pegar a sua chave: {url}",
    keys_google_hint: "Google: cole uma chave simples depois de GOOGLE_API_KEY= ou, no lugar dela, o caminho completo do arquivo da sua conta de serviço depois de GOOGLE_APPLICATION_CREDENTIALS= (o caminho, não o conteúdo).",
    config_saved: "Salvo: {field} = {value}.",
    config_invalid: "Essa configuração não é válida: {detail}. Diga ao seu agente o que você queria e ele corrige.",
    bad_option: "Não entendi esse pedido: {detail}. Diga ao seu agente o que você queria e ele corrige.",
    stopped: "Parei o áudio.",
    nothing_playing: "Nada está tocando.",
    voice_auto_picked: `Ainda não há voz escolhida para {lang}, então usei {voice}. Para escolher outra, diga ao seu agente: "troque a voz".`,
    voice_lang_missing: "O {provider} não tem voz para {lang}, então usou a voz padrão e a pronúncia pode sair estranha. No Windows, adicione uma voz {lang} em Configurações > Hora e idioma > Fala (Gerenciar vozes) e instale o PowerShell 7 (grátis, https://aka.ms/powershell), que consegue usar essas vozes; no Linux peça ao seu agente para instalar uma voz do espeak-ng.",
    // The hook speaks to the agent, which reads English.
    hook_reason: "This task took {minutes} min. Use the voice-recap skill now: write a spoken recap of at most 80 words, in the language of this conversation, and play it. Start with the outcome: it worked, it failed, or you stopped and need the person to decide something. Then say what you did and what comes next.",
    usage: `Uso: ${CMD} <speak|voices|config|key|test|stop> [opções]. Tente: ${CMD} config show`,
    voices_more: "... e mais {count}. Peça uma língua só para ver menos.",
    voices_none: "Nenhuma voz encontrada para {lang}.",
    test_phrase: "Este é um teste do voice-recap.",
    unexpected: `Algo deu errado ({detail}). Diga ao seu agente: "confira o voice-recap".`,
  },
};

export function t(lang, key, params = {}) {
  const table = String(lang ?? "").toLowerCase().startsWith("pt") ? MESSAGES.pt : MESSAGES.en;
  const msg = table[key] ?? MESSAGES.en[key];
  if (msg === undefined) return key;
  // An empty {detail} must not leave "()" behind.
  return msg.replace(/\{(\w+)\}/g, (m, name) => (params[name] !== undefined ? String(params[name]) : m)).replace(/ \(\)/g, "");
}
