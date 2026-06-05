# DinoCloud AgentCore Workshop

Workshop para desplegar un agente de IA usando Amazon Bedrock AgentCore en AWS, con infraestructura definida como código usando CDK (TypeScript).

## Arquitectura

- **InfraStack** — S3 + CloudFront para el frontend React
- **DatabaseStack** — DynamoDB tabla de usuarios
- **AgentcoreStack** — ECR + CodeBuild + Bedrock AgentCore runtime
- **CognitoAuthStack** — Cognito User Pool con Hosted UI (Managed Login)
- **BackendStack** — API Gateway + Lambda (invoke al agente, CRUD de usuarios)
- **FrontendStack** — Deploy del build React a S3 + invalidación de CloudFront

---

## Requisitos previos

- Node.js 18+
- AWS CLI configurado con credenciales válidas (`aws configure`)
- AWS CDK instalado (`npm install -g aws-cdk`)
- CDK bootstrapped en la cuenta/región destino:
  ```bash
  cdk bootstrap aws://<ACCOUNT_ID>/us-east-1
  ```

---

## Paso 0 — Configurar `cdk.json` para que sea único

Antes de cualquier deploy, editá los siguientes campos en `cdk.json` para que los nombres de recursos sean únicos en tu cuenta AWS. Si varios participantes del workshop usan la misma cuenta, cada uno debe usar un `teamName` diferente.

```json
{
  "context": {
    "teamName": "dinocloud",
    "appName": "agentcore-workshop",
    "environment": "dev"
  }
}
```

| Campo | Descripción | Ejemplo |
|---|---|---|
| `teamName` | Identificador de tu equipo o nombre personal. Debe ser único por participante. | `"martin"`, `"team-a"` |
| `appName` | Nombre del proyecto. Normalmente no se cambia. | `"agentcore-workshop"` |
| `environment` | Entorno de deploy. | `"dev"`, `"staging"` |

Estos tres valores forman el **prefix** de todos los recursos:

```
<teamName>-<appName>-<environment>
# ejemplo: martin-agentcore-workshop-dev
```

> **Importante:** `teamName` no debe contener caracteres especiales más allá de letras, números y guiones. Evitá usar el mismo valor que otro participante para no tener conflictos de recursos existentes.

---

## Paso 0 — Bootstrap de CDK

Si es la primera vez que usás CDK en esta cuenta y región, necesitás ejecutar el bootstrap. Esto crea los recursos que CDK necesita para deployar (bucket S3 de staging, roles IAM, etc.):

```bash
cdk bootstrap aws://<ACCOUNT_ID>/us-east-1
```

Podés obtener tu Account ID con:

```bash
aws sts get-caller-identity --query Account --output text
```

> **Nota:** el bootstrap solo se ejecuta una vez por cuenta/región. Si otro participante del workshop ya lo hizo en la misma cuenta, no hace falta repetirlo.

---

## Paso 0 — Instalar dependencias

```bash
npm install
```

---

## Paso 1 — Deploy de infraestructura base (InfraStack)

Primero desplegá únicamente el stack de infraestructura para obtener la URL de CloudFront:

```bash
npm run deploy:paso1
```

Una vez finalizado, anotá la `DistributionUrl` del output:

---

## Paso 1b — Actualizar `frontendUrl` en `cdk.json`

Antes de desplegar el resto de la infraestructura, actualizá el campo `frontendUrl` en `cdk.json` con la URL obtenida en el paso anterior:

```json
{
  "context": {
    "frontendUrl": "https://xxxxxxxxxxxx.cloudfront.net"
  }
}
```

> **Por qué este paso es necesario:** Cognito `UserPoolClient` requiere las `CallbackURLs` como strings literales en el template de CloudFormation — no acepta referencias dinámicas entre stacks (`Fn::ImportValue`). Por eso la URL debe estar disponible en tiempo de síntesis (`cdk synth`), antes del deploy. El valor default `http://localhost:3000` sirve para desarrollo local.

---

## Paso 2 — Deploy del resto de la infraestructura

```bash
npm run deploy:paso2
```

Esto despliega: DatabaseStack, AgentcoreStack, CognitoAuthStack y BackendStack.

> El AgentcoreStack ejecuta un CodeBuild que buildea y pushea la imagen Docker del agente a ECR. Puede tardar varios minutos.

Al finalizar, CloudFormation muestra los outputs de cada stack en la terminal. También podés consultarlos con:

---

## Paso 2b — Configurar variables del frontend

Con los outputs del paso anterior, completá el archivo `resources/frontend/.env.local`:

```bash
cp resources/frontend/.env.local.example resources/frontend/.env.local
```

Editá el archivo con los valores reales:

```dotenv
REACT_APP_COGNITO_REGION=us-east-1
REACT_APP_USER_POOL_ID=<UserPoolId del output de CognitoAuthStack>
REACT_APP_USER_POOL_CLIENT_ID=<UserPoolClientId del output de CognitoAuthStack>
REACT_APP_COGNITO_DOMAIN=<CognitoDomain del output de CognitoAuthStack>
REACT_APP_REDIRECT_URL=<DistributionUrl del output de InfraStack>
REACT_APP_API_URL=<ApiUrl del output de BackendStack>
```

Tabla de mapeo output → variable:

| Stack | Output key | Variable en `.env.local` |
|---|---|---|
| CognitoAuthStack | `UserPoolId` | `REACT_APP_USER_POOL_ID` |
| CognitoAuthStack | `UserPoolClientId` | `REACT_APP_USER_POOL_CLIENT_ID` |
| CognitoAuthStack | `CognitoDomain` | `REACT_APP_COGNITO_DOMAIN` |
| BackendStack | `ApiUrl` | `REACT_APP_API_URL` |
| InfraStack | `DistributionUrl` | `REACT_APP_REDIRECT_URL` |

> **Por qué esto es manual:** estas variables se incrustan en el bundle JS en tiempo de build. Create React App necesita el `.env.production` completo *antes* de compilar, y los valores solo están disponibles *después* del primer deploy de infraestructura.

---

## Paso 3 — Deploy del frontend

```bash
npm run deploy:paso3
```

Este comando hace tres cosas en secuencia:
1. `npm install` en `resources/frontend`
2. `npm run build` — compila React leyendo `.env.production` y genera `resources/frontend/build/`
3. `cdk deploy '*-FrontendStack'` — sube el build a S3 e invalida la caché de CloudFront

Al finalizar, la aplicación está disponible en la URL de CloudFront (`DistributionUrl` del output de InfraStack).

---

## Paso 4 — Crear un usuario en Cognito

Antes de poder iniciar sesión en la aplicación, necesitás crear un usuario en el User Pool.

1. Ingresá a la **AWS Console** → **Cognito** → **User Pools**
2. Seleccioná el User Pool creado: `<prefix>-CognitoAuthStack-user-pool`
3. En el tab **Users**, hacé click en **Create user**
4. Completá los campos:
   - **Invitation message**: `Don't send invitation`
   - **Email address**: email del usuario
   - **Mark email as verified**: ✅ activado
   - **Temporary password**: Dejalo en `Set a password` y elegí una contraseña
5. Click en **Create user**

Al ingresar por primera vez con la contraseña temporal, Cognito pedirá que la cambie por una definitiva.


---

## Comandos útiles

```bash
npx cdk synth          # genera los templates CloudFormation sin deployar
npx cdk diff           # compara el estado actual con el deployado
npx cdk destroy --all  # elimina todos los stacks
```
