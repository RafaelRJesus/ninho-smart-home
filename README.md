# Ninho

Controle da casa em um mapa 3D: toque na luz, no cômodo certo, e ela acende. Junta Tuya/Ekaza e Samsung em um app só, feito para ficar aberto no tablet.

- **Tuya / Ekaza** direto pela rede de casa. A nuvem entra só como reserva. Cada tecla de um interruptor vira um aparelho separado.
- **TV Samsung** direto pela rede de casa: ligar, desligar, volume, canais, setas e aplicativos.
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
npm start
```

O terminal mostra o endereço para abrir no tablet. O primeiro acesso cria o PIN da casa, então faça isso logo depois de iniciar.

### 1. Tuya / Ekaza

O caminho garantido é ter os aparelhos no app **Smart Life**. Dá para conectar mais de uma conta. O login pelo app da Ekaza ainda não foi confirmado: a Tuya costuma aceitar só o Smart Life e o Tuya Smart.

1. No Smart Life, vá em **Eu > engrenagem > Conta e segurança > Código do usuário** e copie o código.
2. No Ninho, abra **Ajustes**, digite o código e toque em **Gerar QR Code**.
3. No Smart Life, toque em **+ > Escanear**, leia o QR Code e confirme.

Não precisa de conta de desenvolvedor nem de assinatura. A internet só é usada para buscar a chave de cada aparelho e como reserva. Ao incluir ou parear um aparelho de novo, use **Ajustes > Procurar aparelhos**.

Esse login usa o registro público do Home Assistant na Tuya, como outros projetos da comunidade. Se um dia a Tuya bloquear, os aparelhos já encontrados continuam funcionando pela rede de casa. A alternativa é um projeto próprio em [platform.tuya.com](https://platform.tuya.com/), com as chaves no `.env`; o período gratuito dele precisa ser renovado.

No Windows, libere o Node.js no firewall para redes privadas. É assim que o Ninho encontra os aparelhos (UDP 6666 e 6667).

### 2. TV Samsung

Funciona com TVs Tizen (2016 em diante), direto pela rede de casa, sem conta e sem custo.

1. Na TV, ative **Ligar com dispositivo móvel** nos ajustes de rede (o nome muda um pouco entre modelos). Sem isso, o Ninho desliga a TV, mas não liga.
2. Com a TV ligada, abra **Ajustes > Procurar TV** no Ninho e toque em **Conectar**.
3. Escolha **Permitir** na tela da TV. É só na primeira vez.

O ar-condicionado Samsung ainda não é suportado.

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
