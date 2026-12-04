#!/usr/bin/env bash
set -euo pipefail
umask 077

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  cat <<'HELP'
Uso: ./deploy.sh

Prepara o .env, executa os testes locais, faz bootstrap/deploy com o CDK
e insere os dez produtos de demonstração. Não usa a AWS CLI.
HELP
  exit 0
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  printf 'Criei .env a partir de .env.example.\n'
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

prompt_secret() {
  local prompt="$1"
  local variable="$2"
  local value

  read -r -s -p "$prompt: " value
  printf '\n'
  if [[ -z "$value" ]]; then
    printf 'O valor não pode ficar vazio.\n' >&2
    exit 1
  fi
  printf -v "$variable" '%s' "$value"
}

if [[ -z "${AWS_ACCESS_KEY_ID:-}" || "$AWS_ACCESS_KEY_ID" == COLE_* ]]; then
  prompt_secret 'AWS Access Key ID' AWS_ACCESS_KEY_ID
fi
if [[ -z "${AWS_SECRET_ACCESS_KEY:-}" || "$AWS_SECRET_ACCESS_KEY" == COLE_* ]]; then
  prompt_secret 'AWS Secret Access Key' AWS_SECRET_ACCESS_KEY
fi
if [[ -z "${AWS_SESSION_TOKEN:-}" || "$AWS_SESSION_TOKEN" == COLE_* ]]; then
  prompt_secret 'AWS Session Token' AWS_SESSION_TOKEN
fi

AWS_REGION="${AWS_REGION:-us-east-1}"
AWS_DEFAULT_REGION="$AWS_REGION"
CDK_STACK_NAME="${CDK_STACK_NAME:-CommerceStack}"

if [[ -z "${SES_SENDER_EMAIL:-}" || "$SES_SENDER_EMAIL" == *exemplo.com* ]]; then
  read -r -p 'E-mail remetente verificado no SES: ' SES_SENDER_EMAIL
fi
if [[ -z "${AWS_ALERT_EMAIL:-}" || "$AWS_ALERT_EMAIL" == *exemplo.com* ]]; then
  read -r -p 'E-mail para alertas de custo e operação: ' AWS_ALERT_EMAIL
fi

for variable in AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_REGION SES_SENDER_EMAIL AWS_ALERT_EMAIL; do
  if [[ "${!variable}" == *$'\n'* || "${!variable}" == *$'\r'* ]]; then
    printf '%s não pode conter quebras de linha.\n' "$variable" >&2
    exit 1
  fi
done

env_tmp="$(mktemp .env.tmp.XXXXXX)"
trap 'rm -f "$env_tmp"' EXIT
cat >"$env_tmp" <<EOF
# Credenciais temporárias AWS. Não compartilhe este arquivo.
AWS_ACCESS_KEY_ID=$AWS_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY=$AWS_SECRET_ACCESS_KEY
AWS_SESSION_TOKEN=$AWS_SESSION_TOKEN

# Região do stack e da identidade SES.
AWS_REGION=$AWS_REGION
AWS_DEFAULT_REGION=$AWS_DEFAULT_REGION
AWS_ACCOUNT_ID=${AWS_ACCOUNT_ID:-}

# Remetente verificado no SES.
SES_SENDER_EMAIL=$SES_SENDER_EMAIL

# Destinatário dos alertas AWS Budgets e SNS operacional.
AWS_ALERT_EMAIL=$AWS_ALERT_EMAIL

CDK_STACK_NAME=$CDK_STACK_NAME
EOF
chmod 600 "$env_tmp"
mv "$env_tmp" .env
trap - EXIT

printf '\nValidando o projeto antes de criar recursos AWS...\n'
npm test
npm run build:frontend

printf '\nPreparando esta conta/região para o CDK...\n'
npx cdk bootstrap

printf '\nImplantando %s...\n' "$CDK_STACK_NAME"
npx cdk deploy "$CDK_STACK_NAME" \
  --outputs-file cdk-outputs.json \
  --parameters "${CDK_STACK_NAME}:VerifiedSenderEmail=${SES_SENDER_EMAIL}" \
  --parameters "${CDK_STACK_NAME}:AlertEmail=${AWS_ALERT_EMAIL}"

read_output() {
  node -e '
    const fs = require("node:fs");
    const [file, stack, key] = process.argv.slice(1);
    const outputs = JSON.parse(fs.readFileSync(file, "utf8"));
    process.stdout.write(outputs[stack]?.[key] ?? "");
  ' cdk-outputs.json "$CDK_STACK_NAME" "$1"
}

products_table="$(read_output ProductsTableName)"
if [[ -z "$products_table" ]]; then
  printf 'Deploy concluído, mas ProductsTableName não apareceu nas saídas do CDK.\n' >&2
  exit 1
fi

printf '\nInserindo catálogo de demonstração em %s...\n' "$products_table"
npm run seed:products -- "$products_table"

printf '\nDeploy concluído. Loja: %s\n' "$(read_output StorefrontUrl)"
printf 'Confirme no e-mail a assinatura SNS de alertas operacionais.\n'
