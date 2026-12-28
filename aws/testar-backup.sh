#!/usr/bin/env bash
set -euo pipefail
origem=monitor-de-erros
copia=monitor-de-erros-teste-de-restauracao

contar() {
  aws dynamodb scan --table-name "$1" --filter-expression "sk = :m" --expression-attribute-values '{":m":{"S":"META"}}' --select COUNT --query Count --output text | awk '{ n += $1 } END { print n + 0 }'
}
apagar() {
  aws dynamodb describe-table --table-name "$copia" >/dev/null 2>&1 || return 0
  aws dynamodb wait table-exists --table-name "$copia"
  aws dynamodb delete-table --table-name "$copia" >/dev/null
  echo "Cópia de teste apagada."
}

if aws dynamodb describe-table --table-name "$copia" >/dev/null 2>&1; then
  echo "Já existe uma cópia de teste. Apague a tabela $copia antes de repetir." >&2
  exit 1
fi
antes=$(contar "$origem")
trap apagar EXIT
inicio=$(date +%s)
echo "Restaurando numa tabela separada. A original não muda. Costuma levar de 5 a 20 minutos."
aws dynamodb restore-table-to-point-in-time --source-table-name "$origem" --target-table-name "$copia" --use-latest-restorable-time >/dev/null
until [ "$(aws dynamodb describe-table --table-name "$copia" --query Table.TableStatus --output text)" = ACTIVE ]; do sleep "${PAUSA:-20}"; done
voltaram=$(contar "$copia")
echo "Erros guardados: $antes. Erros na cópia restaurada: $voltaram. Tempo: $(( ($(date +%s) - inicio) / 60 )) min."
if [ "$voltaram" -lt "$antes" ]; then
  echo "A cópia tem menos erros. Se algum chegou nos últimos 5 minutos, é normal; repita daqui a pouco." >&2
  exit 1
fi
echo "Backup conferido."
