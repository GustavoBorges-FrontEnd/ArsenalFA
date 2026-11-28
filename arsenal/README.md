# Arsenal Futebol Academy — Plataforma de gestão

Painel da escolinha: atletas, presenças, evolução, treinos, financeiro e cobrança pelo WhatsApp.
Frontend em HTML/CSS/JS puro + backend Node.js. **Nenhuma dependência para instalar.**

| Onde roda | Banco de dados |
|---|---|
| No seu computador (`npm start`) | SQLite local (`data/arsenal.db`) — ou Turso, se configurado |
| Na Vercel | **Turso** (SQLite na nuvem, plano gratuito) |

---

## 🚀 Colocar na Vercel (passo a passo)

### 1. Criar o banco grátis no Turso
1. Crie uma conta em **https://turso.tech** (plano Free, sem cartão).
2. No painel, clique em **Create Database** → nome `arsenal` → escolha a região mais próxima (ex.: São Paulo, se houver; senão a dos EUA).
3. Abra o banco criado e copie:
   - a **URL** (começa com `libsql://arsenal-...turso.io`)
   - um **token**: botão **Create Token / Generate Token** (permissão de leitura e escrita, sem expiração).

> Pelo terminal também dá: `turso db show arsenal --url` e `turso db tokens create arsenal`.

### 2. Subir o código para o GitHub
1. Crie um repositório (pode ser privado), ex.: `arsenal-plataforma`.
2. Envie **todo o conteúdo desta pasta** (o `.gitignore` já deixa de fora `data/` e `.env`).

### 3. Criar o projeto na Vercel
1. Em **vercel.com** → **Add New… → Project** → importe o repositório.
2. **Framework Preset:** `Other` (o `vercel.json` já configura o resto).
3. Em **Environment Variables**, cadastre:

| Nome | Valor |
|---|---|
| `TURSO_DATABASE_URL` | a URL copiada do Turso |
| `TURSO_AUTH_TOKEN` | o token copiado do Turso |
| `ADMIN_PASS` | **uma senha nova e forte** para o acesso `ArsenalFA` |
| `ESCOLA_WHATSAPP` | `21973172004` (opcional, já é o padrão) |

4. Clique em **Deploy**. No primeiro acesso o sistema cria as tabelas sozinho.
5. Abra o endereço `https://seu-projeto.vercel.app` e entre com `ArsenalFA` + a senha do `ADMIN_PASS`.

Para trocar a senha depois: altere `ADMIN_PASS` na Vercel e faça **Redeploy** (quem estava logado é desconectado).

### 4. (Opcional) Levar os dados que já estão no seu computador
Se você já cadastrou atletas usando `npm start`:
1. Crie um arquivo `.env` (copie de `.env.example`) com `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`.
2. Rode `npm run migrar` — copia atletas, presenças, pagamentos, lançamentos, treinos e configurações para o Turso.

---

## ⚠️ Plano gratuito da Vercel × uso comercial
O plano **Hobby** (grátis) da Vercel é só para uso **pessoal e não comercial**. Um sistema usado no dia a dia da escolinha
de um cliente é uso comercial: para produção, use o plano **Pro** da Vercel ou outra hospedagem.
O código também roda sem mudanças em qualquer serviço que execute Node (Render, Railway, VPS…):
basta `npm start` com as mesmas variáveis do Turso.

---

## 💻 Rodar no computador
Requisito: **Node.js 22.5 ou mais novo**.
```bash
npm start            # http://localhost:3000
npm run dev          # recarrega sozinho ao salvar
```
Sem `.env`, usa o SQLite local em `data/arsenal.db`. Com as variáveis do Turso no `.env`, usa o mesmo banco da Vercel.

Acesso único: usuário `ArsenalFA`, senha definida em `ADMIN_PASS` (padrão de fábrica em `lib/core.js`; troque antes de usar de verdade).

## 📁 Estrutura
```
arsenal/
├── public/index.html          ← todas as telas (responsivo: celular, tablet, computador)
├── api/index.js               ← função da Vercel (recebe todas as rotas /api/*)
├── lib/core.js                ← regras do sistema: login, atletas, pagamentos, cobrança...
├── lib/db-sqlite.js           ← conexão com SQLite local
├── lib/db-turso.js            ← conexão com Turso (API HTTP, sem pacotes)
├── server.js                  ← servidor local (npm start)
├── scripts/migrar-para-turso.js
├── vercel.json                ← configuração da Vercel (rotas e pasta pública)
└── .env.example               ← modelo das variáveis
```

## 🗄️ Tabelas
| Tabela | Conteúdo |
|---|---|
| `usuarios` | Acesso único da escolinha (senha com hash scrypt) |
| `sessoes_login` | Tokens de login (30 dias) |
| `jogadores` | Atletas, responsável, WhatsApp, mensalidade, vencimento, status de pagamento, evolução, último aviso |
| `presencas` | Chamada por atleta e por dia |
| `pagamentos` | Histórico de mensalidades pagas |
| `lancamentos` | Receitas e despesas (pagar mensalidade gera a receita automaticamente) |
| `treinos` | Sessões agendadas |
| `configuracoes` | Nome da escolinha, responsável, WhatsApp, PIX e textos das mensagens |

## 💬 Cobrança automática
Cada status tem sua mensagem para o WhatsApp do responsável pelo aluno:
**Pendente** → lembrete ("vence em 3 dias") · **Atrasado** → aviso com dias de atraso · **Pago** → confirmação.
Textos editáveis em **Cobrança → Configurar mensagens**, com as variáveis
`{responsavel} {jogador} {valor} {vencimento} {prazo} {atraso} {pix} {escolinha} {resp_escolinha} {whatsapp_escolinha}`.
O botão abre o WhatsApp com a mensagem pronta; o envio é confirmado tocando em enviar
(envio 100% automático exige a API oficial do WhatsApp Business).

## 🔌 API
Todas as rotas, exceto o login, exigem `Authorization: Bearer <token>`.
| Método | Rota | Função |
|---|---|---|
| POST | `/api/auth/login` | `{usuario, senha}` → `{token, user}` |
| POST | `/api/auth/logout` | encerra a sessão |
| GET | `/api/me` · `/api/estado` | usuário logado · todos os dados |
| POST · PUT · DELETE | `/api/jogadores` · `/api/jogadores/:id` | atletas |
| PUT | `/api/jogadores/:id/presenca` · `/evolucao` · `/pagamento` · `/aviso` | chamada, evolução, status, aviso enviado |
| PUT | `/api/config` | dados da escolinha e mensagens |
| POST · DELETE | `/api/lancamentos` · `/api/lancamentos/:id` | receitas e despesas |
| POST · DELETE | `/api/treinos` · `/api/treinos/:id` | sessões de treino |
