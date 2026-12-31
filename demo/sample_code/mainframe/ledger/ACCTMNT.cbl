      * ACCOUNT MAINTENANCE: THE BACK OFFICE OPENS AND CLOSES ACCOUNTS.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. ACCTMNT.
       DATA DIVISION.
       LINKAGE SECTION.
       01  LK-ACTION              PIC X(5).
       01  LK-ACCOUNT             PIC X(8).
       PROCEDURE DIVISION USING LK-ACTION LK-ACCOUNT.
           IF LK-ACTION = 'OPEN '
               EXEC SQL
                   INSERT INTO ACCOUNTS (ACCOUNT_NO, BALANCE, RESERVED)
                   VALUES (:LK-ACCOUNT, 0, 0)
               END-EXEC
           ELSE
               EXEC SQL
                   UPDATE ACCOUNTS SET CLOSED_ON = CURRENT DATE
                    WHERE ACCOUNT_NO = :LK-ACCOUNT AND BALANCE = 0
               END-EXEC
           END-IF.
           GOBACK.
