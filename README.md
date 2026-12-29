# Ninho

Controle da casa em um mapa 3D: toque na luz, no cômodo certo, e ela acende. Junta Tuya/Ekaza e Samsung em um app só, feito para ficar aberto no tablet.

- **Tuya / Ekaza** direto pela rede de casa. A nuvem entra só como reserva. Cada tecla de um interruptor vira um aparelho separado.
- **Samsung** (TV, ar-condicionado) pela API do SmartThings.
- **Cenas** por toque ou com dia e horário.
- **Comando por texto**, como "apagar as luzes da sala", sem serviço externo.

## Ver funcionando agora

Precisa do Node.js 22.9 ou mais novo.

```bash
npm install
npm run demo
```

Abra http://localhost:3001 e crie um PIN. Os aparelhos são de mentira.

## Usar na sua casa

O Ninho precisa rodar em um computador **ligado na mesma rede dos aparelhos**. Em um servidor na internet, o controle local da Tuya não funciona.

```bash
npm install
cp .env.example .env    # no Windows: copy .env.example .env
npm start
```

O terminal mostra o endereço para abrir no tablet. O primeiro acesso cria o PIN da casa, então faça isso logo depois de iniciar.

### 1. Tuya / Ekaza

1. Em [platform.tuya.com](https://platform.tuya.com/), crie um projeto em **Cloud > Development** com o data center **Western America**.
2. Em **Devices > Link Tuya App Account**, leia o QR Code com o app Smart Life ou Ekaza.
3. Copie o Access ID e o Access Secret da aba **Overview** para o `.env` e reinicie o Ninho.

Se o app da Ekaza recusar o QR Code, pareie os aparelhos no Smart Life.

A nuvem é necessária uma vez, para buscar a chave de cada aparelho. Se você parear um aparelho de novo, a chave muda: use **Ajustes > Procurar aparelhos**.

No Windows, libere o Node.js no firewall para redes privadas. É assim que o Ninho encontra os aparelhos (UDP 6666 e 6667).

### 2. Samsung

> **Atenção:** desde novembro de 2026, criar o app na Samsung exige um plano pago do SmartThings. Sem ele, use o Ninho só com Tuya/Ekaza.

O token pessoal da Samsung vence em 24 horas, por isso o Ninho usa um app OAuth, que se renova sozinho.

1. Instale a [CLI do SmartThings](https://github.com/SmartThingsCommunity/smartthings-cli) e rode `smartthings smartapps:create` (nas versões antigas, `apps:create`).
2. Dê um nome e uma descrição, marque os escopos `r:devices:*`, `w:devices:*` e `x:devices:*` e informe o Redirect URI `https://httpbin.org/get`.
3. Copie o Client ID e o Client Secret para o `.env` e reinicie.
4. Em **Ajustes**, toque em **Autorizar conta Samsung** e cole o endereço da página que abrir.

Para um teste rápido, coloque um token pessoal em `SMARTTHINGS_TOKEN`.

### 3. Planta

Em **Planta**, crie os cômodos com as medidas em metros, arraste cada um para o lugar e escolha onde fica cada aparelho.

## Iniciar junto com o computador (Linux)

Crie `/etc/systemd/system/ninho.service`, trocando usuário e pasta:

```ini
[Unit]
Description=Ninho
After=network-online.target

[Service]
User=rafael
WorkingDirectory=/home/rafael/ninho-smart-home
ExecStart=/usr/bin/npm start
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now ninho
```

## Segurança

Use só na rede de casa e não abra a porta no roteador. Os dados ficam em `data/ninho.json`, com as chaves dos aparelhos: faça backup desse arquivo e não o publique.

## Desenvolvimento

```bash
npm run dev:server   # API em :3001
npm run dev:web      # interface em :5173
npm run check        # lint, testes e build
```

Para incluir outra marca, crie um driver em `server/drivers` com `status`, `discover`, `start`, `stop`, `refresh` e `send`, e registre em `server/index.js`.
