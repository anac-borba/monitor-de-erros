import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { Cofre, Pessoa } from "../../src/pessoas.ts";
import { db, TableName, todos } from "./dados.ts";

const Key = (chave: string) => ({ pk: "PESSOAS", sk: chave });

export const cofre: Cofre = {
  ler: async (c) => (await db.send(new GetCommand({ TableName, Key: Key(c), ConsistentRead: true }))).Item as Pessoa | undefined,
  listar: async () => await todos({ KeyConditionExpression: "pk = :p", ConsistentRead: true, ExpressionAttributeValues: { ":p": "PESSOAS" } }) as Pessoa[],
  gravar: async (c, p) => { await db.send(new PutCommand({ TableName, Item: { ...Key(c), ...p } })); },
  apagar: async (c) => !!(await db.send(new DeleteCommand({ TableName, Key: Key(c), ReturnValues: "ALL_OLD" }))).Attributes,
  usar: async (c, passo) => {
    try {
      await db.send(new UpdateCommand({ TableName, Key: Key(c), UpdateExpression: "SET ultimo = :p", ConditionExpression: "ultimo < :p", ExpressionAttributeValues: { ":p": passo } }));
      return true;
    } catch (e: any) {
      if (e.name === "ConditionalCheckFailedException") return false;
      throw e;
    }
  },
};
