terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

provider "aws" {
  region = var.regiao
  default_tags { tags = { projeto = "monitor-de-erros" } }
}

variable "regiao" {
  type    = string
  default = "us-east-2"
}

variable "email" {
  type        = string
  description = "Recebe os alarmes do CloudWatch"
  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.email))
    error_message = "Informe um e-mail válido."
  }
}

variable "projetos" {
  type        = string
  default     = ""
  description = "Projetos com chave fixa, no formato Nome|https://origem|chave, separados por ponto e vírgula"
}

variable "nome" {
  type    = string
  default = "monitor-de-erros"
}

data "aws_caller_identity" "eu" {}
data "aws_partition" "atual" {}

locals {
  parametros = "arn:${data.aws_partition.atual.partition}:ssm:${var.regiao}:${data.aws_caller_identity.eu.account_id}:parameter/monitor-de-erros"
  endereco   = aws_apigatewayv2_api.api.api_endpoint
  indice     = "${aws_dynamodb_table.tabela.arn}/index/por-situacao"

  funcoes = {
    receber = {
      prazo = 10, variaveis = { FILA = aws_sqs_queue.fila.url }, segredos = ["sal"]
      pode  = [{ acoes = ["dynamodb:GetItem"], em = [aws_dynamodb_table.tabela.arn], chaves = [] }, { acoes = ["sqs:SendMessage"], em = [aws_sqs_queue.fila.arn], chaves = [] }]
    }
    processar = {
      prazo = 30, variaveis = { ENDERECO = local.endereco }, segredos = ["webhook", "segredo-avisos"]
      pode = [
        { acoes = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:DeleteItem"], em = [aws_dynamodb_table.tabela.arn], chaves = [] },
        { acoes = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"], em = [aws_sqs_queue.fila.arn], chaves = [] },
      ]
    }
    painel = {
      prazo = 15, variaveis = {}, segredos = ["token", "webhook", "segredo-avisos"]
      pode  = [{ acoes = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:DeleteItem"], em = [aws_dynamodb_table.tabela.arn, local.indice], chaves = [] }]
    }
    vigia = {
      prazo = 150, variaveis = { ENDERECO = local.endereco }, segredos = ["webhook", "segredo-avisos"]
      pode = [
        { acoes = ["dynamodb:GetItem", "dynamodb:PutItem"], em = [aws_dynamodb_table.tabela.arn], chaves = ["VIGIA"] },
        { acoes = ["dynamodb:Query", "dynamodb:DeleteItem"], em = [aws_dynamodb_table.tabela.arn], chaves = ["AVISOS", "PROJETOS", "V#*"] },
        { acoes = ["dynamodb:Query"], em = [local.indice], chaves = [] },
      ]
    }
    exportar = {
      prazo = 30, variaveis = {}, segredos = []
      pode  = [{ acoes = ["dynamodb:Query"], em = [local.indice], chaves = [] }]
    }
  }
}

resource "aws_dynamodb_table" "tabela" {
  name                        = var.nome
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  dynamic "attribute" {
    for_each = { pk = "S", sk = "S", gpk = "S", gsk = "N" }
    content {
      name = attribute.key
      type = attribute.value
    }
  }
  global_secondary_index {
    name            = "por-situacao"
    hash_key        = "gpk"
    range_key       = "gsk"
    projection_type = "ALL"
  }
  ttl {
    attribute_name = "expira"
    enabled        = true
  }
  point_in_time_recovery {
    enabled                 = true
    recovery_period_in_days = 35
  }
}

resource "aws_sqs_queue" "falhas" {
  name                      = "${var.nome}-falhas.fifo"
  fifo_queue                = true
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "fila" {
  name                       = "${var.nome}.fifo"
  fifo_queue                 = true
  visibility_timeout_seconds = 180
  message_retention_seconds  = 345600
  sqs_managed_sse_enabled    = true
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.falhas.arn, maxReceiveCount = 5 })
}

data "archive_file" "codigo" {
  for_each    = toset(["receber", "processar", "painel", "vigia", "exportar"])
  type        = "zip"
  source_file = "${path.module}/../dist/${each.key}/index.mjs"
  output_path = "${path.module}/.pacotes/${each.key}.zip"
}

data "aws_iam_policy_document" "assumir" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "permissoes" {
  for_each = local.funcoes

  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.registros[each.key].arn}:*"]
  }
  dynamic "statement" {
    for_each = each.value.pode
    content {
      actions   = statement.value.acoes
      resources = statement.value.em
      dynamic "condition" {
        for_each = length(statement.value.chaves) > 0 ? [statement.value.chaves] : []
        content {
          test     = "ForAllValues:StringLike"
          variable = "dynamodb:LeadingKeys"
          values   = condition.value
        }
      }
    }
  }
  dynamic "statement" {
    for_each = length(each.value.segredos) > 0 ? [each.value.segredos] : []
    content {
      actions   = ["ssm:GetParameters"]
      resources = [for s in statement.value : "${local.parametros}/${s}"]
    }
  }
}

resource "aws_cloudwatch_log_group" "registros" {
  for_each          = toset(["receber", "processar", "painel", "vigia", "exportar"])
  name              = "/aws/lambda/${var.nome}-${each.key}"
  retention_in_days = 14
}

resource "aws_iam_role" "papel" {
  for_each           = local.funcoes
  name               = "${var.nome}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.assumir.json
}

resource "aws_iam_role_policy" "permissoes" {
  for_each = local.funcoes
  name     = "so-o-necessario"
  role     = aws_iam_role.papel[each.key].id
  policy   = data.aws_iam_policy_document.permissoes[each.key].json
}

resource "aws_lambda_function" "funcao" {
  for_each         = local.funcoes
  function_name    = "${var.nome}-${each.key}"
  role             = aws_iam_role.papel[each.key].arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  memory_size      = 256
  timeout          = each.value.prazo
  filename         = data.archive_file.codigo[each.key].output_path
  source_code_hash = data.archive_file.codigo[each.key].output_base64sha256

  environment { variables = merge({ TABELA = aws_dynamodb_table.tabela.name, PROJETOS = var.projetos }, each.value.variaveis) }
  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.registros[each.key].name
  }
  depends_on = [aws_iam_role_policy.permissoes]
}

resource "aws_lambda_event_source_mapping" "fila" {
  event_source_arn        = aws_sqs_queue.fila.arn
  function_name           = aws_lambda_function.funcao["processar"].arn
  batch_size              = 5
  function_response_types = ["ReportBatchItemFailures"]
  scaling_config { maximum_concurrency = 2 }
}

resource "aws_apigatewayv2_api" "api" {
  name          = var.nome
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_stage" "padrao" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true
  default_route_settings {
    throttling_rate_limit  = 20
    throttling_burst_limit = 40
  }
}

resource "aws_apigatewayv2_integration" "funcao" {
  for_each               = toset(["receber", "painel"])
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.funcao[each.key].invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "rota" {
  for_each  = { "POST /api/{chave}/events" = "receber", "OPTIONS /api/{chave}/events" = "receber", "$default" = "painel" }
  api_id    = aws_apigatewayv2_api.api.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.funcao[each.value].id}"
}

resource "aws_lambda_permission" "api" {
  for_each      = toset(["receber", "painel"])
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.funcao[each.key].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/*/*"
}

resource "aws_cloudwatch_event_rule" "de_hora_em_hora" {
  name                = "${var.nome}-vigia"
  schedule_expression = "rate(1 hour)"
}

resource "aws_cloudwatch_event_target" "vigia" {
  rule  = aws_cloudwatch_event_rule.de_hora_em_hora.name
  arn   = aws_lambda_function.funcao["vigia"].arn
  input = "{}"
}

resource "aws_lambda_permission" "vigia" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.funcao["vigia"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.de_hora_em_hora.arn
}

resource "aws_sns_topic" "alarmes" { name = "${var.nome}-alarmes" }

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarmes.arn
  protocol  = "email"
  endpoint  = var.email
}

resource "aws_cloudwatch_metric_alarm" "alarme" {
  for_each = {
    eventos-perdidos  = { texto = "Eventos que falharam cinco vezes", espaco = "AWS/SQS", medida = "ApproximateNumberOfMessagesVisible", de = { QueueName = aws_sqs_queue.falhas.name }, conta = "Maximum", periodo = 300, limite = 1 }
    fila-atrasada     = { texto = "Eventos esperando há mais de dez minutos", espaco = "AWS/SQS", medida = "ApproximateAgeOfOldestMessage", de = { QueueName = aws_sqs_queue.fila.name }, conta = "Maximum", periodo = 300, limite = 600 }
    entrada-com-erro  = { texto = "A função que recebe os eventos está falhando", espaco = "AWS/Lambda", medida = "Errors", de = { FunctionName = aws_lambda_function.funcao["receber"].function_name }, conta = "Sum", periodo = 300, limite = 1 }
    vigia-com-erro    = { texto = "A função que vigia os sites está falhando", espaco = "AWS/Lambda", medida = "Errors", de = { FunctionName = aws_lambda_function.funcao["vigia"].function_name }, conta = "Sum", periodo = 3600, limite = 1 }
  }
  alarm_name          = "${var.nome}-${each.key}"
  alarm_description   = each.value.texto
  namespace           = each.value.espaco
  metric_name         = each.value.medida
  dimensions          = each.value.de
  statistic           = each.value.conta
  period              = each.value.periodo
  evaluation_periods  = 1
  threshold           = each.value.limite
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarmes.arn]
}

output "endereco" { value = local.endereco }
