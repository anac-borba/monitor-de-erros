#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --silent
npm run -s aws:montar
cd aws
sam deploy --stack-name monitor-de-erros --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset
aws cloudformation deploy --stack-name monitor-de-erros-github --template-file github.yaml --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset
echo
echo "Valor da variável MONITOR_PAPEL, no repositório do Armazém:"
aws cloudformation describe-stacks --stack-name monitor-de-erros-github --query "Stacks[0].Outputs[?OutputKey=='PapelDoArmazem'].OutputValue" --output text
