"""Confere se o Terraform criaria os mesmos recursos, prazos e permissões do template do SAM.

Uso: terraform show -json plano > plano.json && python aws/terraform/igual.py plano.json
"""
import json
import sys
from pathlib import Path

import yaml


class Leitor(yaml.SafeLoader):
    pass


Leitor.add_multi_constructor("!", lambda c, s, n: c.construct_scalar(n) if isinstance(n, yaml.ScalarNode) else c.construct_sequence(n, deep=True) if isinstance(n, yaml.SequenceNode) else c.construct_mapping(n, deep=True))
sam = yaml.load((Path(__file__).parent.parent / "template.yaml").read_text(), Leitor)["Resources"]
plano = json.loads(Path(sys.argv[1]).read_text())
recursos = plano["planned_values"]["root_module"]["resources"]


def de(tipo):
    return [r["values"] for r in recursos if r["type"] == tipo]


def lista(x):
    return x if isinstance(x, list) else [x]


def funcoes_sam():
    for r in sam.values():
        if r["Type"] == "AWS::Serverless::Function":
            p = r["Properties"]
            acoes = {a for politica in p["Policies"] for s in politica["Statement"] for a in lista(s["Action"])}
            yield p["FunctionName"], p["Timeout"], acoes


def funcoes_tf():
    politicas = {}
    for r in plano["prior_state"]["values"]["root_module"]["resources"] if "prior_state" in plano else []:
        if r["type"] == "aws_iam_policy_document" and r.get("index"):
            politicas[r["index"]] = r["values"]
    for r in plano.get("resource_changes", []):
        if r["type"] == "aws_iam_policy_document" and r.get("index"):
            politicas[r["index"]] = r["change"]["after"]
    for f in de("aws_lambda_function"):
        nome = f["function_name"].rsplit("-", 1)[1]
        acoes = {a for s in politicas[nome]["statement"] for a in s["actions"]} - {"logs:CreateLogStream", "logs:PutLogEvents", "sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"}
        yield f["function_name"], f["timeout"], acoes


diferencas = []


def comparar(oque, a, b):
    if a != b:
        diferencas.append(f"{oque}\n  SAM:       {a}\n  Terraform: {b}")


comparar("funções, prazos e permissões", sorted((n, t, sorted(a)) for n, t, a in funcoes_sam()), sorted((n, t, sorted(a)) for n, t, a in funcoes_tf()))
comparar("alarmes", sorted((r["Properties"]["AlarmName"], r["Properties"]["MetricName"], r["Properties"]["Threshold"]) for r in sam.values() if r["Type"] == "AWS::CloudWatch::Alarm"),
         sorted((a["alarm_name"], a["metric_name"], a["threshold"]) for a in de("aws_cloudwatch_metric_alarm")))
comparar("filas", sorted((r["Properties"]["QueueName"], r["Properties"]["MessageRetentionPeriod"]) for r in sam.values() if r["Type"] == "AWS::SQS::Queue"), sorted((q["name"], q["message_retention_seconds"]) for q in de("aws_sqs_queue")))
tabela, ela = sam["Tabela"]["Properties"], de("aws_dynamodb_table")[0]
comparar("proteções da tabela", (tabela["DeletionProtectionEnabled"], tabela["PointInTimeRecoverySpecification"]["RecoveryPeriodInDays"], tabela["TimeToLiveSpecification"]["AttributeName"]),
         (ela["deletion_protection_enabled"], ela["point_in_time_recovery"][0]["recovery_period_in_days"], ela["ttl"][0]["attribute_name"]))
limite = sam["Api"]["Properties"]["DefaultRouteSettings"]
rota = de("aws_apigatewayv2_stage")[0]["default_route_settings"][0]
comparar("limite da entrada", (limite["ThrottlingRateLimit"], limite["ThrottlingBurstLimit"]), (rota["throttling_rate_limit"], rota["throttling_burst_limit"]))

if diferencas:
    sys.exit("O Terraform e o SAM não estão iguais.\n\n" + "\n\n".join(diferencas))
print("O Terraform cria o mesmo que o SAM.")
