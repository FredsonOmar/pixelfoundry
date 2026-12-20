# Animações e variações no PixelFoundry

O usuário escolheu as três melhorias: preservar o ritmo, comparar variações antes do ZIP e delimitar várias animações na mesma folha. A proposta mantém o processamento local, o editor bilíngue e a leitura de projetos antigos.

## Abordagem

- Usar o tempo de cada quadro na prévia e nos metadados. Um valor global simplifica o cálculo, mas perde pausas. Exibir a duração de um ciclo considerando o arredondamento do formato, inclusive o mínimo de 20 ms do codificador GIF atual.
- No diálogo de exportação, aceitar intervalos opcionais como `Idle: 1-4` e `Run: 5-8`. A posição começa em 1 para quem edita e em 0 no arquivo. Escolha técnica: intervalos valem para a exportação; manter rótulos na linha do tempo também exigiria regras de edição, reordenação e migração. Sem intervalos, preservar os padrões atuais.
- Comparar as variações antes de baixar, agrupando escalas da mesma combinação visual. Calcular as miniaturas em sequência, com cancelamento, a partir da mesma imagem que o ZIP. Uma captura única evita mudanças se a reprodução avançar.

Não alterar o formato de projeto, a resolução das imagens, a interface da linha de comando ou os arquivos do Blender. Validar casos mistos, limites, cancelamento e compatibilidade. Manter as alterações locais.
