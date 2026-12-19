momo1971@momo1971 valheim-web-open-world-rpg-threejs % cloudflared tunnel --config /dev/null --url http://127.0.0.1:8080
2026-12-18T18:22:45Z ERR Configuration file /dev/null was empty
2026-12-18T18:22:45Z INF Thank you for trying Cloudflare Tunnel. Doing so, without a Cloudflare account, is a quick way to experiment and try it out. However, be aware that these account-less Tunnels have no uptime guarantee, are subject to the Cloudflare Online Services Terms of Use (https://www.cloudflare.com/website-terms/), and Cloudflare reserves the right to investigate your use of Tunnels for violations of such terms. If you intend to use Tunnels in production you should use a pre-created named tunnel by following: https://developers.cloudflare.com/cloudflare-one/connections/connect-apps
2026-12-18T18:22:45Z INF Requesting new quick Tunnel on trycloudflare.com...
2026-12-18T18:22:49Z INF +--------------------------------------------------------------------------------------------+
2026-12-18T18:22:49Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |
2026-12-18T18:22:49Z INF |  https://assure-notices-hello-fusion.trycloudflare.com                                     |
2026-12-18T18:22:49Z INF +--------------------------------------------------------------------------------------------+
2026-12-18T18:22:49Z INF Cannot determine default configuration path. No file [config.yml config.yaml] in [~/.cloudflared ~/.cloudflare-warp ~/cloudflare-warp /etc/cloudflared /usr/local/etc/cloudflared]
2026-12-18T18:22:49Z INF Version 2026.12.2 (Checksum 6b3c444c21e27459635425efcba9b0bba50d36d77e088a3d8d2d9707115877d5)
2026-12-18T18:22:49Z INF GOOS: darwin, GOVersion: go1.27.5, GoArch: arm64
2026-12-18T18:22:49Z INF Settings: map[config:/dev/null ha-connections:1 url:http://127.0.0.1:8080]
2026-12-18T18:22:49Z INF cloudflared will not automatically update if installed by a package manager.
2026-12-18T18:22:49Z INF Generated Connector ID: 35618a34-4974-4c54-8a9e-565251695ea8
2026-12-18T18:22:49Z INF Initial protocol quic
2026-12-18T18:22:49Z INF ICMP proxy will use 192.168.1.7 as source for IPv4
2026-12-18T18:22:49Z INF ICMP proxy will use fe80::1c75:8f42:2556:8421 in zone en1 as source for IPv6
2026-12-18T18:22:49Z INF Created ICMP proxy listening on 192.168.1.7:0
2026-12-18T18:22:49Z INF ICMP proxy will use 192.168.1.7 as source for IPv4
2026-12-18T18:22:49Z INF ICMP proxy will use fe80::1c75:8f42:2556:8421 in zone en1 as source for IPv6
2026-12-18T18:22:49Z INF Starting metrics server on 127.0.0.1:20244/metrics
2026-12-18T18:22:49Z INF Tunnel connection curve preferences: [X25519MLKEM768 CurveP256] connIndex=0 event=0 ip=198.41.200.53
2026-12-18T18:22:49Z INF Registered tunnel connection connIndex=0 connection=9ca67014-fa47-48f2-b70d-3bb2c4e49e00 event=0 ip=198.41.200.53 key_exchange=X25519MLKEM768 location=hkg11 protocol=quic signature_algorithm=ECDSA
2026-12-18T18:22:55Z INF +-------------------------------------------------------------------------------------+
2026-12-18T18:22:55Z INF |                               CONNECTIVITY PRE-CHECKS                               |
2026-12-18T18:22:55Z INF +-------------------------------------------------------------------------------------+
2026-12-18T18:22:55Z INF |  COMPONENT         TARGET                     STATUS  DETAILS                       |
2026-12-18T18:22:55Z INF |  DNS Resolution    region1.v2.argotunnel.com  PASS    DNS Resolved successfully     |
2026-12-18T18:22:55Z INF |  DNS Resolution    region2.v2.argotunnel.com  PASS    DNS Resolved successfully     |
2026-12-18T18:22:55Z INF |  UDP Connectivity  region1.v2.argotunnel.com  PASS    QUIC connection successful    |
2026-12-18T18:22:55Z INF |  UDP Connectivity  region2.v2.argotunnel.com  PASS    QUIC connection successful    |
2026-12-18T18:22:55Z INF |  TCP Connectivity  region1.v2.argotunnel.com  PASS    HTTP/2 connection successful  |
2026-12-18T18:22:55Z INF |  TCP Connectivity  region2.v2.argotunnel.com  PASS    HTTP/2 connection successful  |
2026-12-18T18:22:55Z INF |  Cloudflare API    api.cloudflare.com:443     PASS    API is reachable              |
2026-12-18T18:22:55Z INF |                                                                                     |
2026-12-18T18:22:55Z INF |  SUMMARY: Environment is healthy. cloudflared will use 'quic' as primary protocol.  |
2026-12-18T18:22:55Z INF +-------------------------------------------------------------------------------------+
2026-12-18T18:22:55Z INF precheck component="DNS Resolution" details="DNS Resolved successfully" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=region1.v2.argotunnel.com
2026-12-18T18:22:55Z INF precheck component="DNS Resolution" details="DNS Resolved successfully" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=region2.v2.argotunnel.com
2026-12-18T18:22:55Z INF precheck component="UDP Connectivity" details="QUIC connection successful" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=region1.v2.argotunnel.com
2026-12-18T18:22:55Z INF precheck component="UDP Connectivity" details="QUIC connection successful" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=region2.v2.argotunnel.com
2026-12-18T18:22:55Z INF precheck component="TCP Connectivity" details="HTTP/2 connection successful" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=region1.v2.argotunnel.com
2026-12-18T18:22:55Z INF precheck component="TCP Connectivity" details="HTTP/2 connection successful" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=region2.v2.argotunnel.com
2026-12-18T18:22:55Z INF precheck component="Cloudflare API" details="API is reachable" run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 status=pass target=api.cloudflare.com:443
2026-12-18T18:22:55Z INF precheck complete hard_fail=false run_id=c36b816c-f5b2-4d4c-b442-cef4de587ae9 suggested_protocol=quic


 https://assure-notices-hello-fusion.trycloudflare.com  

curl  https://assure-notices-hello-fusion.trycloudflare.com  
momo1971@momo1971 valheim-web-open-world-rpg-threejs % curl https://assure-notices-hello-fusion.trycloudflare.com
curl: (6) Could not resolve host: assure-notices-hello-fusion.trycloudflare.com

the deployed github page  https://theinkspots.github.io/valheim-web-open-world-rpg-threejs/?ws=https://troubleshooting-epinions-displaying-migration.trycloudflare.com ; still error : Unable to connect signaling server at wss://troubleshooting-epinions-displaying-migration.trycloudflare.com ; momo1971@momo1971 valheim-web-open-world-rpg-threejs % HOST=127.0.0.1 PORT=8080 pnpm run server
$ tsx server/signalingServer.ts
[Signaling] Listening on ws://127.0.0.1:8080 ;; momo1971@momo1971 valheim-web-open-world-rpg-threejs % cloudflared tunnel --url http://127.0.0.1:8080
2026-12-18T18:14:24Z INF Thank you for trying Cloudflare Tunnel. Doing so, without a Cloudflare account, is a quick way to experiment and try it out. However, be aware that these account-less Tunnels have no uptime guarantee, are subject to the Cloudflare Online Services Terms of Use (https://www.cloudflare.com/website-terms/), and Cloudflare reserves the right to investigate your use of Tunnels for violations of such terms. If you intend to use Tunnels in production you should use a pre-created named tunnel by following: https://developers.cloudflare.com/cloudflare-one/connections/connect-apps
2026-12-18T18:14:24Z INF Requesting new quick Tunnel on trycloudflare.com...
2026-12-18T18:14:27Z INF +--------------------------------------------------------------------------------------------+
2026-12-18T18:14:27Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |
2026-12-18T18:14:27Z INF |  https://troubleshooting-epinions-displaying-migration.trycloudflare.com                   |
2026-12-18T18:14:27Z INF +--------------------------------------------------------------------------------------------+
2026-12-18T18:14:27Z INF Version 2026.12.2 (Checksum 6b3c444c21e27459635425efcba9b0bba50d36d77e088a3d8d2d9707115877d5)
2026-12-18T18:14:27Z INF GOOS: darwin, GOVersion: go1.27.5, GoArch: arm64
2026-12-18T18:14:27Z INF Settings: map[cred-file:/Users/momo1971/.cloudflared/8522091f-d888-4372-bf51-c446e633fe73.json credentials-file:/Users/momo1971/.cloudflared/8522091f-d888-4372-bf51-c446e633fe73.json ha-connections:1 url:http://127.0.0.1:8080]
2026-12-18T18:14:27Z INF cloudflared will not automatically update if installed by a package manager.
2026-12-18T18:14:27Z INF Generated Connector ID: 0c6b8549-297b-4b69-a290-e4897c614b69
2026-12-18T18:14:27Z INF Initial protocol quic
2026-12-18T18:14:27Z INF ICMP proxy will use 192.168.1.7 as source for IPv4
2026-12-18T18:14:27Z INF ICMP proxy will use fe80::1c75:8f42:2556:8421 in zone en1 as source for IPv6
2026-12-18T18:14:27Z INF Created ICMP proxy listening on 192.168.1.7:0
2026-12-18T18:14:27Z INF ICMP proxy will use 192.168.1.7 as source for IPv4
2026-12-18T18:14:27Z INF ICMP proxy will use fe80::1c75:8f42:2556:8421 in zone en1 as source for IPv6
2026-12-18T18:14:27Z INF Starting metrics server on 127.0.0.1:20243/metrics
2026-12-18T18:14:27Z INF Tunnel connection curve preferences: [X25519MLKEM768 CurveP256] connIndex=0 event=0 ip=198.41.200.73
2026-12-18T18:14:28Z INF Registered tunnel connection connIndex=0 connection=389c7578-55ca-4684-b2ee-6d50322ec702 event=0 ip=198.41.200.73 key_exchange=X25519MLKEM768 location=hkg10 protocol=quic signature_algorithm=ECDSA
2026-12-18T18:14:33Z INF +-------------------------------------------------------------------------------------+
2026-12-18T18:14:33Z INF |                               CONNECTIVITY PRE-CHECKS                               |
2026-12-18T18:14:33Z INF +-------------------------------------------------------------------------------------+
2026-12-18T18:14:33Z INF |  COMPONENT         TARGET                     STATUS  DETAILS                       |
2026-12-18T18:14:33Z INF |  DNS Resolution    region1.v2.argotunnel.com  PASS    DNS Resolved successfully     |
2026-12-18T18:14:33Z INF |  DNS Resolution    region2.v2.argotunnel.com  PASS    DNS Resolved successfully     |
2026-12-18T18:14:33Z INF |  UDP Connectivity  region1.v2.argotunnel.com  PASS    QUIC connection successful    |
2026-12-18T18:14:33Z INF |  UDP Connectivity  region2.v2.argotunnel.com  PASS    QUIC connection successful    |
2026-12-18T18:14:33Z INF |  TCP Connectivity  region1.v2.argotunnel.com  PASS    HTTP/2 connection successful  |
2026-12-18T18:14:33Z INF |  TCP Connectivity  region2.v2.argotunnel.com  PASS    HTTP/2 connection successful  |
2026-12-18T18:14:33Z INF |  Cloudflare API    api.cloudflare.com:443     PASS    API is reachable              |
2026-12-18T18:14:33Z INF |                                                                                     |
2026-12-18T18:14:33Z INF |  SUMMARY: Environment is healthy. cloudflared will use 'quic' as primary protocol.  |
2026-12-18T18:14:33Z INF +-------------------------------------------------------------------------------------+
2026-12-18T18:14:33Z INF precheck component="DNS Resolution" details="DNS Resolved successfully" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=region1.v2.argotunnel.com
2026-12-18T18:14:33Z INF precheck component="DNS Resolution" details="DNS Resolved successfully" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=region2.v2.argotunnel.com
2026-12-18T18:14:33Z INF precheck component="UDP Connectivity" details="QUIC connection successful" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=region1.v2.argotunnel.com
2026-12-18T18:14:33Z INF precheck component="UDP Connectivity" details="QUIC connection successful" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=region2.v2.argotunnel.com
2026-12-18T18:14:33Z INF precheck component="TCP Connectivity" details="HTTP/2 connection successful" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=region1.v2.argotunnel.com
2026-12-18T18:14:33Z INF precheck component="TCP Connectivity" details="HTTP/2 connection successful" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=region2.v2.argotunnel.com
2026-12-18T18:14:33Z INF precheck component="Cloudflare API" details="API is reachable" run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 status=pass target=api.cloudflare.com:443
2026-12-18T18:14:33Z INF precheck complete hard_fail=false run_id=88df7a96-cd06-44bc-8a8b-353d6faf9970 suggested_protocol=quic
