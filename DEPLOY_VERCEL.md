# Guia de Instalação, Configuração e Publicação na Vercel — QR CODE DINÂMICO

Este documento descreve todas as etapas necessárias para configurar o Firebase, o Cloudinary, o domínio próprio e publicar a plataforma **QR CODE DINÂMICO** em produção na Vercel.

---

## 1. Pré-requisitos

- Node.js 20 ou superior
- Conta no [Firebase](https://console.firebase.google.com) com **Firestore** e **Firebase Authentication (Google)** habilitados
- Conta no [Cloudinary](https://cloudinary.com) para armazenamento seguro dos logotipos enviados pelos usuários
- Conta na [Vercel](https://vercel.com)
- Um domínio próprio (ex.: `qr.seudominio.com`) para os endereços permanentes dos QR Codes

---

## 2. Variáveis de Ambiente

Copie `.env.example` para `.env` em desenvolvimento local e cadastre as mesmas variáveis em **Vercel → Project Settings → Environment Variables**:

| Variável | Onde é usada | Descrição |
|---|---|---|
| `PUBLIC_QR_BASE_URL` | Servidor | Domínio público permanente usado nos QR Codes (ex.: `https://qr.seudominio.com`, sem barra no final). |
| `CLOUDINARY_CLOUD_NAME` | Servidor | Cloud Name da sua conta Cloudinary. |
| `CLOUDINARY_API_KEY` | Servidor | API Key do Cloudinary. |
| `CLOUDINARY_API_SECRET` | **Apenas Servidor** | API Secret usada exclusivamente no backend para gerar assinaturas SHA-1 de upload/exclusão. Nunca exponha com prefixo `VITE_`. |
| `CLOUDINARY_UPLOAD_FOLDER` | Servidor | Pasta base no Cloudinary (padrão: `qr-code-dinamico/logos`). |
| `VITE_FIREBASE_API_KEY` | Cliente / Servidor | API Key do app Web do Firebase (opcional no AI Studio, onde `firebase-applet-config.json` já é usado). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Cliente / Servidor | Auth Domain do Firebase. |
| `VITE_FIREBASE_PROJECT_ID` | Cliente / Servidor | Project ID do Firebase. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Cliente / Servidor | Storage Bucket do Firebase. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Cliente / Servidor | Messaging Sender ID do Firebase. |
| `VITE_FIREBASE_APP_ID` | Cliente / Servidor | App ID Web do Firebase. |
| `VITE_FIREBASE_DATABASE_ID` | Cliente / Servidor | ID do banco Firestore (use `(default)` ou o ID do banco nomeado). |

---

## 3. Configuração do Firebase

1. No Console do Firebase, ative **Authentication → Sign-in method → Google**.
2. Em **Authentication → Settings → Authorized domains**, adicione o seu domínio de produção (ex.: `qr.seudominio.com` e `seu-projeto.vercel.app`).
3. Publique as regras de segurança incluídas no arquivo `firestore.rules` na raiz do projeto:
   ```bash
   firebase deploy --only firestore:rules
   ```
4. **Revise e audite** `firestore.rules` antes de compartilhar amplamente o sistema em produção.

---

## 4. Configuração do Cloudinary

1. Acesse o Dashboard do Cloudinary e copie **Cloud Name**, **API Key** e **API Secret**.
2. Cadastre essas três variáveis no servidor (Secrets no AI Studio ou Environment Variables na Vercel).
3. O envio de logotipos ocorre com **upload assinado no servidor** (`/api/cloudinary/sign`): o navegador solicita uma assinatura temporária autenticada com o token Firebase do usuário e envia a imagem diretamente ao Cloudinary sem jamais ter acesso à `CLOUDINARY_API_SECRET`.

---

## 5. Configuração do Domínio Próprio e DNS na Vercel

Para garantir que os QR Codes impressos permaneçam válidos por anos, utilize um subdomínio dedicado sob seu controle (por exemplo: `qr.seudominio.com`):

1. Na Vercel, acesse **Project → Settings → Domains** e adicione `qr.seudominio.com`.
2. No provedor de DNS do seu domínio, crie o registro indicado pela Vercel:
   - **Subdomínio (`qr.seudominio.com`)**: registro `CNAME` apontando para `cname.vercel-dns.com`.
   - **Domínio raiz (`seudominio.com`)**: registro `A` apontando para `76.76.21.21`.
3. Aguarde a propagação do DNS e a emissão automática do certificado SSL/TLS pela Vercel.
4. Defina `PUBLIC_QR_BASE_URL=https://qr.seudominio.com` nas variáveis de ambiente da Vercel e realize um novo deploy.

---

## 6. Arquitetura de Alta Performance do Redirecionamento (`/q/:slug`)

- **Roteamento sem salto extra**: o `vercel.json` encaminha internamente (`rewrite`) `/q/:slug` para a função serverless Node.js `api/q/[slug].ts`, na região `gru1` (São Paulo). *(Se o seu banco Firestore estiver na América do Norte, ex.: `us-east1`, altere `"regions": ["gru1"]` para `["iad1"]` no `vercel.json` para manter função e banco na mesma região.)*
- **Leitura direta de baixíssima latência**: `api/q/[slug].ts` **não** carrega o SDK pesado do Firebase; executa **uma única consulta REST direta por ID do documento** (`publicRedirects/{slug}` com máscara de campos), respeitando integralmente `firestore.rules`.
- **Analytics 100% assíncrono (não bloqueante)**: o servidor envia o **HTTP 307 Temporary Redirect** com `Location: <URL final>` e `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate` imediatamente, e só então agenda o registro de analytics em segundo plano via `waitUntil` da Vercel.
- **Zero páginas intermediárias e zero AI Studio**: o endpoint nunca carrega o app React, nunca passa pelo Google AI Studio e prioriza `PUBLIC_QR_BASE_URL` ou o domínio oficial da Vercel (`VERCEL_PROJECT_PRODUCTION_URL`).
- **Status desativado / arquivado / inexistente**: retorna **HTTP 404 Not Found** sem cabeçalho `Location` e sem expor URLs anteriores.
- **URL curta e compatibilidade retroativa**: novos códigos iniciam com 5 caracteres aleatórios não sequenciais (ex.: `/q/aB3x9`, escalando automaticamente para 6–8 caracteres em caso de colisão), preservando 100% dos QR Codes existentes de 6–32 caracteres.

---

## 7. Desenvolvimento Local e Testes de Performance e Redirecionamento

```bash
npm install
npm run dev
```

### Checklist de validação com `curl`

1. Crie um QR Code dinâmico apontando para `https://exemplo.com/pagina-a`.
2. Verifique os cabeçalhos, a ausência de saltos intermediários e o tempo de resposta (`Server-Timing`):
   ```bash
   curl -sS -D - -o /dev/null -w "status=%{http_code} ttfb=%{time_starttransfer}s total=%{time_total}s\n" https://qr.seudominio.com/q/aB3x9
   ```
   Confirme exatamente **um** redirecionamento `HTTP/2 307`, `location: https://exemplo.com/pagina-a` e `cache-control: no-store, no-cache, must-revalidate, proxy-revalidate`.
3. Verifique a cadeia completa até o destino final (`-L`):
   ```bash
   curl -sS -L -D - -o /dev/null -w "redirects=%{num_redirects} final_url=%{url_effective} total=%{time_total}s\n" https://qr.seudominio.com/q/aB3x9
   ```
   Confirme `redirects=1` (ou os saltos exclusivos do próprio site de destino) e zero passagem pelo Google AI Studio ou rotas intermediárias.
4. Altere o link de destino para `https://exemplo.com/pagina-b` e repita o teste — o cabeçalho `location` deve refletir imediatamente a nova URL.
5. Desative o QR Code no painel e repita o `curl` — o retorno deve ser `HTTP/2 404` sem cabeçalho `location`.
6. Antes de enviar lotes para gráfica, imprima uma amostra física no tamanho e substrato finais e teste a leitura em diferentes smartphones.
