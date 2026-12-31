-- Accounts Table (DB2): the balance of record. Every other balance in the bank is a copy of this one.
CREATE TABLE ACCOUNTS (
  ACCOUNT_NO  CHAR(8)        NOT NULL PRIMARY KEY,
  SORT_CODE   CHAR(6)        NOT NULL,
  BALANCE     DECIMAL(13,2)  NOT NULL,
  RESERVED    DECIMAL(13,2)  NOT NULL WITH DEFAULT 0,
  CLOSED_ON   DATE
);
